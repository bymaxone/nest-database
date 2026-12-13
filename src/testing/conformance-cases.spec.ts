/**
 * Unit tests for the registry of the adapter conformance kit.
 *
 * Layer: unit.
 * Goal: the registry lists the cases of the catalogue in order, with stable unique ids, frozen; and
 * the kit's sources import only `node:` builtins, the core and the shared entry by package
 * specifier, and relative files, so no test framework or container library reaches a consumer.
 * Mocks: none.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { ADAPTER_CONFORMANCE_CASES } from './conformance-cases'

/** The ids of the catalogue, in order. */
const CATALOGUE_IDS: readonly string[] = [
  'lifecycle.handle-before-open',
  'lifecycle.open-opens-no-socket',
  'lifecycle.close-idle-graceful',
  'lifecycle.close-past-deadline-destroys',
  'lifecycle.close-idempotent',
  'lifecycle.reads-after-close-rejected',
  'pool.snapshot-identity',
  'pool.limit-respected',
  'pool.exhausted-classified',
  'pool.acquire-observed',
  'pool.unsupported-option-refused',
  'outage.classify-never-throws',
  'outage.unreachable-ping',
  'outage.server-stopped-held-connection',
  'outage.server-stopped-idle-connections',
  'outage.server-error-not-outage',
  'outage.recovers-after-restart',
  'capabilities.static-and-prefixed',
  'admin-budget.reads-with-application-pool-held',
  'admin-budget.application-in-use-unchanged',
  'admin-budget.admin-pool-bounded',
  'admin-reads.capabilities-honoured',
  'admin-reads.datasets-bounded',
  'admin-reads.datasets-stable-order',
  'admin-reads.sessions-include-self',
  'admin-reads.slow-operations-recorded',
  'admin-reads.text-within-cap',
  'admin-reads.inline-constant-withheld',
  'admin-reads.withheld-reason-consistent',
  'admin-reads.session-clients-bounded',
  'admin-reads.admin-access-shape',
  'admin-reads.server-version-stable',
  'admin-reads.timeout-frees-connection',
  'admin-reads.pre-aborted-signal',
  'read-only.reads-under-read-only-account',
  'read-only.store-and-statistics-unchanged',
  'secrets.none-in-any-output',
  'sections.resolve-on-healthy-server'
]

/** What an id looks like: a group, a dot and a kebab-case name. */
const ID_PATTERN = /^[a-z-]+\.[a-z0-9-]+$/

/**
 * Lists the module specifiers a source text imports, requires or imports dynamically.
 *
 * @param text - The source text.
 * @returns The specifiers.
 */
function specifiersOf(text: string): string[] {
  return ts.preProcessFile(text, true, true).importedFiles.map((file) => file.fileName)
}

/**
 * Lists the specifiers a kit source may not import.
 *
 * @param text - The source text.
 * @returns The specifiers that are not a builtin with the `node:` prefix, the core, the shared
 *   entry or a relative path.
 */
function disallowedImports(text: string): string[] {
  const allowed = new Set(['@bymax-one/nest-database', '@bymax-one/nest-database/shared'])
  return specifiersOf(text).filter(
    (specifier) =>
      !specifier.startsWith('node:') && !specifier.startsWith('.') && !allowed.has(specifier)
  )
}

/**
 * Lists the non-spec TypeScript sources under a directory.
 *
 * @param directory - The directory to walk.
 * @returns The file paths.
 */
function kitSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return kitSources(path)
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : []
  })
}

describe('ADAPTER_CONFORMANCE_CASES', () => {
  /**
   * Catalogue order.
   *
   * The registry lists the cases of the catalogue, in order.
   */
  it('lists the cases of the catalogue in order', () => {
    // Act
    const ids = ADAPTER_CONFORMANCE_CASES.map((conformanceCase) => conformanceCase.id)

    // Assert
    expect(ids).toEqual(CATALOGUE_IDS)
  })

  /**
   * Stable ids.
   *
   * Ids are unique and match `<group>.<kebab-name>`.
   */
  it('has unique ids that match the pattern', () => {
    // Arrange
    const ids = ADAPTER_CONFORMANCE_CASES.map((conformanceCase) => conformanceCase.id)

    // Assert
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(id).toMatch(ID_PATTERN)
    }
  })

  /**
   * Titles and runs.
   *
   * Every case has a title an end-to-end suite can use and a function to run.
   */
  it('gives every case a title and a run function', () => {
    for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) {
      expect(conformanceCase.title.length).toBeGreaterThan(0)
      expect(typeof conformanceCase.run).toBe('function')
    }
  })

  /**
   * Immutability.
   *
   * The array and every case are frozen, so a consumer cannot rename or replace a case.
   */
  it('freezes the array and every case', () => {
    // Assert
    expect(Object.isFrozen(ADAPTER_CONFORMANCE_CASES)).toBe(true)
    for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) {
      expect(Object.isFrozen(conformanceCase)).toBe(true)
    }
  })
})

describe('the kit imports', () => {
  /**
   * Allowed imports.
   *
   * No source of `src/testing/` outside the specs imports anything but `node:` builtins, the core,
   * the shared entry or a relative file; in particular no test framework and no container library.
   */
  it('only reach node builtins, the core, the shared entry and relative files', () => {
    // Arrange
    const sources = kitSources(__dirname)

    // Act
    const offenders = sources.flatMap((file) =>
      disallowedImports(readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
    )

    // Assert
    expect(sources.length).toBeGreaterThan(5)
    expect(offenders).toEqual([])
  })

  /**
   * The scan itself.
   *
   * It flags a test framework, a driver, a container library, an unprefixed builtin and a
   * dynamic or required import, and lets the allowed specifiers through.
   */
  it('flags every import the kit may not make', () => {
    // Arrange
    const text = [
      "import { it } from '@jest/globals'",
      "import type { Mock } from 'jest-mock'",
      "import assert from 'assert'",
      "import '@bymax-one/nest-database/testing'",
      "const pg = require('pg')",
      "const containers = await import('testcontainers')",
      "import fine from 'node:assert/strict'",
      "import { DatabaseException } from '@bymax-one/nest-database'",
      "import { SESSION_STATES } from '@bymax-one/nest-database/shared'",
      "import { helper } from './helper'",
      "import { other } from '../other'"
    ].join('\n')

    // Act
    const offenders = disallowedImports(text)

    // Assert
    expect(offenders).toEqual([
      '@jest/globals',
      'jest-mock',
      'assert',
      '@bymax-one/nest-database/testing',
      'pg',
      'testcontainers'
    ])
  })
})
