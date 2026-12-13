/**
 * Unit tests for the sections case of the conformance kit.
 *
 * Layer: unit.
 * Goal: the case resolves on a conformant scripted adapter, reads every declared section at the
 * smallest, the default and the largest limit, and fails when a section is refused, rejects or
 * resolves a malformed outcome.
 * Mocks: none; the scripted harness stands in for a server and a flawed adapter is a patch of it.
 */
import { AssertionError } from 'node:assert'

import { readerPatchFor, resolvingPatch, runCase } from '../../../test/support/case-helpers'
import { SECTIONS_CASES } from './sections-cases'

import type { ScriptedOptions } from '../../../test/support/scripted-harness'
import type { AdminReadOutcome, DatabaseReadContext } from '@bymax-one/nest-database'

const ID = 'sections.resolve-on-healthy-server'

/** One call of `readSection`, as a spy records it. */
interface SectionCall {
  id: string
  limit: number
}

/**
 * Runs the case.
 *
 * @param options - The defects and the capabilities of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(options?: ScriptedOptions): Promise<unknown> {
  return runCase(SECTIONS_CASES, ID, options)
}

/**
 * Builds a patch that records every call of `readSection` and answers as the real reader does.
 *
 * @param calls - Filled with every call.
 * @returns A patch for the scripted harness.
 */
function spyingOnSections(calls: SectionCall[]): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(['standard'], (real) => ({
    readSection: (
      id: string,
      params: { limit: number },
      context: DatabaseReadContext
    ): Promise<AdminReadOutcome<unknown>> => {
      calls.push({ id, limit: params.limit })
      return real.readSection(id, params, context)
    }
  }))
}

/** The sections a test declares. */
const TWO_SECTIONS: NonNullable<ScriptedOptions['capabilities']> = {
  sections: [
    { id: 'fake.first', title: 'First', description: 'The first.', isList: false },
    { id: 'fake.second', title: 'Second', description: 'The second.', isList: true }
  ]
}

describe('SECTIONS_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the one sections case, frozen.
   */
  it('lists the one case of the catalogue', () => {
    // Assert
    expect(SECTIONS_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([ID])
    expect(Object.isFrozen(SECTIONS_CASES)).toBe(true)
  })

  describe(ID, () => {
    /**
     * Conformant adapter.
     *
     * Every declared section resolves `ok` on a healthy server.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run()).toBeUndefined()
    })

    /**
     * No declared section.
     *
     * An engine with no section has nothing to read, and the case passes without a read.
     */
    it('passes without a read when no section is declared', async () => {
      // Arrange
      const calls: SectionCall[] = []

      // Act
      const error = await run({ capabilities: { sections: [] }, patch: spyingOnSections(calls) })

      // Assert
      expect(error).toBeUndefined()
      expect(calls).toEqual([])
    })

    /**
     * Every section at three limits.
     *
     * Each declared section is read with the smallest limit, the default and the largest the
     * options accept, one after the other.
     */
    it('reads every declared section at the limits 1, 20 and 500', async () => {
      // Arrange
      const calls: SectionCall[] = []

      // Act
      const error = await run({ capabilities: TWO_SECTIONS, patch: spyingOnSections(calls) })

      // Assert
      expect(error).toBeUndefined()
      expect(calls).toEqual([
        { id: 'fake.first', limit: 1 },
        { id: 'fake.first', limit: 20 },
        { id: 'fake.first', limit: 500 },
        { id: 'fake.second', limit: 1 },
        { id: 'fake.second', limit: 20 },
        { id: 'fake.second', limit: 500 }
      ])
    })

    /**
     * A section that is not available.
     *
     * With a reason of the closed set and a remedy that is text, or `null`, the case passes.
     */
    it.each([
      ['a remedy', 'Install the extension.'],
      ['no remedy', null],
      ['an empty remedy', '']
    ])('accepts not_available with %s', async (_label, remedy) => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readSection', {
        status: 'not_available',
        reason: 'source_not_installed',
        remedy
      })

      // Act / Assert
      expect(await run({ patch })).toBeUndefined()
    })

    /**
     * A reason outside the closed set, a remedy that is not text.
     *
     * Both fail.
     */
    it.each([
      ['a reason outside the closed set', { reason: 'broken', remedy: null }],
      ['a remedy that is a number', { reason: 'source_disabled', remedy: 3 }],
      ['no remedy member', { reason: 'source_disabled' }]
    ])('fails with %s', async (_label, fields) => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readSection', {
        status: 'not_available',
        ...fields
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A refusal.
     *
     * A declared section that resolves `not_supported` fails: the capability promised it.
     */
    it('fails when a declared section is refused', async () => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readSection', { status: 'not_supported' })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A refusal of the second section.
     *
     * Every section is checked, not only the first.
     */
    it('fails when only the second declared section is refused', async () => {
      // Arrange
      const patch = readerPatchFor(['standard'], (real) => ({
        readSection: (id, params, context): Promise<AdminReadOutcome<unknown>> =>
          id === 'fake.second'
            ? Promise.resolve({ status: 'not_supported' } as const)
            : real.readSection(id, params, context)
      }))

      // Act
      const error = await run({ capabilities: TWO_SECTIONS, patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A refusal at one limit.
     *
     * Every limit is checked, not only the first.
     */
    it.each([1, 20, 500])('fails when only the limit %s is refused', async (limit) => {
      // Arrange
      const patch = readerPatchFor(['standard'], (real) => ({
        readSection: (id, params, context): Promise<AdminReadOutcome<unknown>> =>
          params.limit === limit
            ? Promise.resolve({ status: 'not_supported' } as const)
            : real.readSection(id, params, context)
      }))

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A section that rejects.
     *
     * A rejection on a healthy server is the failure the case looks for, and it propagates.
     */
    it('fails when a section rejects', async () => {
      // Arrange
      const failure = new Error('section failed')
      const patch = readerPatchFor(['standard'], () => ({
        readSection: (): Promise<never> => Promise.reject(failure)
      }))

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBe(failure)
    })

    /**
     * A malformed outcome.
     *
     * An outcome that is not an envelope fails.
     */
    it.each([[null], ['ok'], [{ status: 'unknown' }]])(
      'fails when the outcome is %j',
      async (outcome) => {
        // Arrange
        const patch = resolvingPatch(['standard'], 'readSection', outcome)

        // Act
        const error = await run({ patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )
  })
})
