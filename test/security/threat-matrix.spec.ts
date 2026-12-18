/**
 * The threat matrix is complete and true to the sources.
 *
 * Layer: security (static). The gate `pnpm check:threats` proves the dynamic half, that each named
 * test fails when its mitigation is removed; this spec proves what can be proven without running
 * Jest: the matrix holds the twenty-one threats of the specification's table with their titles
 * verbatim, each names a test that exists, and each patch applies to its file exactly once.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { applyRemoval, THREAT_IDS, validateMatrix } from '../../scripts/check-threat-matrix.mjs'
import { THREAT_MATRIX } from './threat-matrix'

const REPO_ROOT = join(__dirname, '..', '..')

/**
 * Reads the threats table of the specification: the id and the title of each row.
 *
 * @returns The rows, in the order the table lists them.
 */
function specificationThreats(): { id: string; title: string }[] {
  const text = readFileSync(join(REPO_ROOT, 'docs', 'technical_specification.md'), 'utf8')
  const section = text.slice(text.indexOf('### 13.2 Threats and Mitigations'))
  return [...section.matchAll(/^\| (T\d+)\s+\| (.+?)\s+\| /gm)]
    .map(([, id, cell]) => ({ id: String(id), title: String(cell).replaceAll('**', '') }))
    .slice(0, THREAT_IDS.length)
}

/**
 * Lists the names a spec file can compose: each `describe` name with each test name.
 *
 * @param source - The text of the spec file.
 * @returns The full names, as Jest writes them.
 */
function fullNamesOf(source: string): string[] {
  const suites = [...source.matchAll(/describe\(\s*'([^']+)'/g)].map(([, name]) => String(name))
  const tests = [...source.matchAll(/\bit\(\s*'([^']+)'/g)].map(([, name]) => String(name))
  return suites.flatMap((suite) => tests.map((test) => `${suite} ${test}`))
}

describe('the threat matrix', () => {
  it('holds the twenty-one threats of the specification, with their titles verbatim', () => {
    // Arrange
    const threats = specificationThreats()

    // Assert
    expect(validateMatrix(THREAT_MATRIX)).toStrictEqual([])
    expect(THREAT_MATRIX.map(({ id }) => id)).toStrictEqual([...THREAT_IDS])
    expect(threats).toHaveLength(THREAT_IDS.length)
    expect(THREAT_MATRIX.map(({ id, title }) => ({ id, title }))).toStrictEqual(threats)
  })

  it('names, for every threat, a test that exists in its spec file', () => {
    // Arrange
    const missing = THREAT_MATRIX.filter(
      ({ testFile, testName }) =>
        !fullNamesOf(readFileSync(join(REPO_ROOT, testFile), 'utf8')).includes(testName)
    ).map(({ id }) => id)

    // Assert
    expect(missing).toStrictEqual([])
  })

  it('gives every threat its own test, apart from the threats one test shares', () => {
    // Arrange
    const tests = THREAT_MATRIX.map(({ testFile, testName }) => `${testFile}:${testName}`)

    // Assert
    expect(new Set(tests).size).toBe(THREAT_MATRIX.length)
  })

  it('applies every removal patch to its file exactly once, and changes the text', () => {
    // Arrange
    const unapplied = THREAT_MATRIX.flatMap(({ id, removal }) => {
      try {
        const source = readFileSync(join(REPO_ROOT, removal.file), 'utf8')
        return applyRemoval(source, removal) === source ? [id] : []
      } catch {
        return [id]
      }
    })

    // Assert
    expect(unapplied).toStrictEqual([])
  })

  it('patches only files under src', () => {
    // Assert
    expect(
      THREAT_MATRIX.filter(({ removal }) => !removal.file.startsWith('src/')).map(({ id }) => id)
    ).toStrictEqual([])
  })
})
