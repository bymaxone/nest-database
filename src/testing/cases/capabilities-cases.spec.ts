/**
 * Unit tests for the capabilities case of the conformance kit.
 *
 * Layer: unit.
 * Goal: the case resolves on conformant capabilities and fails, with an `AssertionError`, on
 * capabilities that throw, change, misname the engine or the contract, omit or mistype a common
 * read, or carry a section id that is not prefixed by the engine or is repeated.
 * Mocks: none; the scripted harness stands in for a server.
 */
import { AssertionError } from 'node:assert'

import { failureOf, findCase, runCase } from '../../../test/support/case-helpers'
import { asDouble } from '../../../test/support/casts'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { CAPABILITIES_CASES } from './capabilities-cases'

import type { DatabaseCapabilities, IDatabaseAdapter } from '@bymax-one/nest-database'

const CASE = findCase(CAPABILITIES_CASES, 'capabilities.static-and-prefixed')

/** How a test rewrites the capabilities an adapter reports. */
type Rewrite = (capabilities: DatabaseCapabilities) => DatabaseCapabilities

/**
 * Builds a patch that rewrites the capabilities.
 *
 * @param rewrite - The change to apply to the real capabilities.
 * @param when - Which states of the adapter the change applies to.
 * @returns A patch for `createScriptedHarness`.
 */
function rewriting(
  rewrite: Rewrite,
  when: 'always' | 'before_open' | 'after_open' | 'second_call' | 'third_call' = 'always'
): (base: IDatabaseAdapter) => Partial<IDatabaseAdapter> {
  return (base) => {
    let isOpen = false
    let calls = 0
    return {
      open: async (context): Promise<void> => {
        await base.open(context)
        isOpen = true
      },
      describeCapabilities: (): DatabaseCapabilities => {
        calls += 1
        const isChanged =
          when === 'always' ||
          (when === 'before_open' && !isOpen) ||
          (when === 'after_open' && isOpen) ||
          (when === 'second_call' && calls === 2) ||
          (when === 'third_call' && calls === 3)
        return isChanged ? rewrite(base.describeCapabilities()) : base.describeCapabilities()
      }
    }
  }
}

/**
 * Replaces the engine name.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities of another engine.
 */
function withEngine(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  return { ...capabilities, engine: 'other' }
}

/**
 * Replaces the contract version.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities of another contract version.
 */
function withContractVersion(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  return { ...capabilities, contractVersion: 99 }
}

/**
 * Drops one common read.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities that omit `admin_access`.
 */
function withoutAdminAccess(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  const commonReads = Object.fromEntries(
    Object.entries(capabilities.commonReads).filter(([read]) => read !== 'admin_access')
  )
  return { ...capabilities, commonReads: commonReads as DatabaseCapabilities['commonReads'] }
}

/**
 * Adds a member that is not a common read.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities with an extra common read.
 */
function withExtraRead(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  const commonReads = { ...capabilities.commonReads, extra: true }
  return { ...capabilities, commonReads: commonReads }
}

/**
 * Makes one common read a number.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities where `store_size` is `1`.
 */
function withNumericRead(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  const commonReads = { ...capabilities.commonReads, store_size: 1 }
  return {
    ...capabilities,
    commonReads: asDouble<DatabaseCapabilities['commonReads']>(commonReads)
  }
}

/**
 * Builds a rewrite that gives the first section another id.
 *
 * @param id - The id to give.
 * @returns The rewrite.
 */
function withSectionId(id: string): Rewrite {
  return (capabilities) => ({
    ...capabilities,
    sections: capabilities.sections.slice(0, 1).map((section) => ({ ...section, id }))
  })
}

/**
 * Repeats the first section.
 *
 * @param capabilities - The real capabilities.
 * @returns Capabilities with the same section twice.
 */
function withRepeatedSection(capabilities: DatabaseCapabilities): DatabaseCapabilities {
  return {
    ...capabilities,
    sections: [...capabilities.sections.slice(0, 1), ...capabilities.sections.slice(0, 1)]
  }
}

/**
 * Runs the case on an adapter whose capabilities are rewritten.
 *
 * @param patch - The patch for the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(patch?: ReturnType<typeof rewriting>): Promise<unknown> {
  return runCase(CAPABILITIES_CASES, CASE.id, patch === undefined ? {} : { patch })
}

describe('CAPABILITIES_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the one capabilities case.
   */
  it('lists the one case of the catalogue', () => {
    // Assert
    expect(CAPABILITIES_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([
      'capabilities.static-and-prefixed'
    ])
    expect(Object.isFrozen(CAPABILITIES_CASES)).toBe(true)
  })

  describe('capabilities.static-and-prefixed', () => {
    /**
     * Conformant adapter.
     *
     * Static capabilities of the engine, with every common read a boolean and prefixed sections.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run()).toBeUndefined()
    })

    /**
     * Capabilities that throw.
     *
     * `describeCapabilities()` must be callable before `open` and after it.
     */
    it.each([
      ['before open', 'before_open'],
      ['after open', 'after_open']
    ] as const)('fails when describeCapabilities throws %s', async (_label, when) => {
      // Arrange
      const patch = rewriting((): DatabaseCapabilities => {
        throw new Error('capabilities')
      }, when)

      // Act
      const error = await run(patch)

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Capabilities that change.
     *
     * The same value twice, and the same before and after `open`.
     */
    it.each([
      ['between two calls', 'second_call'],
      ['only at the third call', 'third_call'],
      ['once the adapter is open', 'after_open']
    ] as const)('fails when the capabilities change %s', async (_label, when) => {
      // Arrange
      const patch = rewriting(
        (capabilities) => ({ ...capabilities, hasSessionClients: !capabilities.hasSessionClients }),
        when
      )

      // Act
      const error = await run(patch)

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Identity.
     *
     * The engine is the adapter's and the contract version the core's.
     */
    it.each([
      ['another engine', withEngine],
      ['another contract version', withContractVersion],
      ['a missing common read', withoutAdminAccess],
      ['an extra common read', withExtraRead],
      ['a common read that is not a boolean', withNumericRead],
      ['an unprefixed section id', withSectionId('summary')],
      ['a section id with another engine prefix', withSectionId('postgres.summary')],
      ['a section id with the engine name but no dot', withSectionId('scripted_summary')],
      ['a repeated section id', withRepeatedSection]
    ])('fails with %s', async (_label, rewrite) => {
      // Act
      const error = await run(rewriting(rewrite))

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * No section.
     *
     * An adapter without sections has nothing to prefix.
     */
    it('passes when the adapter declares no section', async () => {
      // Act
      const error = await failureOf(CASE, createScriptedHarness({ capabilities: { sections: [] } }))

      // Assert
      expect(error).toBeUndefined()
    })
  })
})
