/**
 * Tests of the threat-matrix gate.
 *
 * Layer: unit (gate script).
 * Goal: the patch applier refuses a text that occurs zero or two times; the validator refuses a
 * matrix of eighteen entries, a repeated id and an entry with a missing field; the Jest runner reads
 * the report of a run; and an entry is proven only when its test passes as it is and fails, as a
 * test, once its mitigation is gone.
 * Mocks: none for the pure functions; the effects of `proveEntry` are replaced by functions that
 * record what they were asked, and the runner is run against a stand-in for Jest in a temporary
 * directory.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  applyRemoval,
  copyRepository,
  countOccurrences,
  escapeRegExp,
  jestArguments,
  outcomeOf,
  proveEntry,
  parseArguments,
  proveMatrix,
  runJest,
  THREAT_IDS,
  validateMatrix
} from '../check-threat-matrix.mjs'

interface Entry {
  id: string
  title: string
  testFile: string
  testName: string
  removal: { file: string; find: string; replace: string }
}

/**
 * Builds one well-formed entry.
 *
 * @param id - The threat id.
 * @returns The entry.
 */
function entryOf(id: string): Entry {
  return {
    id,
    title: `Threat ${id}`,
    testFile: 'test/security/threats.spec.ts',
    testName: `${id} a test`,
    removal: { file: 'src/a.ts', find: 'const guard = true', replace: 'const guard = false' }
  }
}

/** The first entry of the matrix. */
const FIRST = entryOf('T1')

/** A full matrix. */
const MATRIX: Entry[] = THREAT_IDS.map(entryOf)

/** What a Jest report says, reduced to the figures the gate reads. */
interface Report {
  numPassedTests: number
  numFailedTests: number
  numFailedTestSuites: number
}

/**
 * Builds a Jest result.
 *
 * @param report - The figures, or `null` when no report was written.
 * @returns The result.
 */
function resultOf(report: Partial<Report> | null): { status: number; report: Report | null } {
  return {
    status: 0,
    report:
      report === null
        ? null
        : { numPassedTests: 0, numFailedTests: 0, numFailedTestSuites: 0, ...report }
  }
}

describe('applyRemoval', () => {
  it('replaces a text that occurs exactly once', () => {
    // Arrange / Act
    const patched = applyRemoval('a; const guard = true; b', FIRST.removal)

    // Assert
    expect(patched).toBe('a; const guard = false; b')
  })

  it('refuses a text that does not occur', () => {
    // Act / Assert
    expect(() => applyRemoval('nothing here', FIRST.removal)).toThrow(/occurs 0 times/)
  })

  it('refuses a text that occurs twice', () => {
    // Act / Assert
    expect(() => applyRemoval('const guard = true; const guard = true', FIRST.removal)).toThrow(
      /occurs 2 times/
    )
  })

  it('refuses an empty text and a replacement that changes nothing', () => {
    // Act / Assert
    expect(() => applyRemoval('x', { find: '', replace: 'y' })).toThrow(/empty/)
    expect(() => applyRemoval('x', { find: 'x', replace: 'x' })).toThrow(/equals/)
  })

  it('replaces with the replacement as written, whatever dollar signs it holds', () => {
    // Arrange / Act
    const patched = applyRemoval('a b c', { find: 'b', replace: '$& $1 $$' })

    // Assert
    expect(patched).toBe('a $& $1 $$ c')
  })
})

describe('countOccurrences and escapeRegExp', () => {
  it('counts without overlaps', () => {
    // Act / Assert
    expect(countOccurrences('aaaa', 'aa')).toBe(2)
    expect(countOccurrences('abc', 'x')).toBe(0)
  })

  it('escapes every metacharacter so a test name matches literally', () => {
    // Act / Assert
    expect(escapeRegExp('T1 a (b) [c] {d} e.f g|h i*j k+l m?n ^o $p \\q')).toBe(
      'T1 a \\(b\\) \\[c\\] \\{d\\} e\\.f g\\|h i\\*j k\\+l m\\?n \\^o \\$p \\\\q'
    )
  })
})

describe('validateMatrix', () => {
  it('accepts a full matrix', () => {
    // Act / Assert
    expect(validateMatrix(MATRIX)).toStrictEqual([])
  })

  it('refuses a value that is not an array', () => {
    // Act / Assert
    expect(validateMatrix({})).toStrictEqual(['the matrix is not an array'])
  })

  it('refuses nineteen entries and names the missing threat', () => {
    // Act
    const problems = validateMatrix(MATRIX.slice(0, 19))

    // Assert
    expect(problems).toStrictEqual(['expected 20 entries, found 19', 'T20 is missing'])
  })

  it('refuses a repeated id', () => {
    // Arrange
    const repeated = [...MATRIX.slice(0, 19), entryOf('T19')]

    // Act
    const problems = validateMatrix(repeated)

    // Assert
    expect(problems).toStrictEqual(['the id T19 is repeated', 'T20 is missing'])
  })

  it('refuses an entry with a field missing', () => {
    // Arrange
    const broken = MATRIX.map((entry) =>
      entry.id === 'T5'
        ? { ...entry, testName: '', removal: { ...entry.removal, replace: undefined } }
        : entry
    )

    // Act
    const problems = validateMatrix(broken)

    // Assert
    expect(problems).toStrictEqual(['T5 has no testName', 'T5 has no removal.replace'])
  })
})

describe('jestArguments and outcomeOf', () => {
  it('runs Jest through the repository invocation, on one exact test', () => {
    // Act
    const args = jestArguments({
      testFile: 'a.spec.ts',
      testName: 'T1 a (b)',
      configFile: 'c.ts',
      outputFile: '/tmp/r.json'
    })

    // Assert
    expect(args.slice(0, 3)).toStrictEqual([
      '--experimental-vm-modules',
      '--disable-warning=ExperimentalWarning',
      join('node_modules', 'jest', 'bin', 'jest.js')
    ])
    expect(args).toContain('^T1 a \\(b\\)$')
    expect(args).toContain('--outputFile=/tmp/r.json')
    expect(args).toContain('c.ts')
    expect(
      jestArguments({ testFile: 'a', testName: 'b', outputFile: 'o' }).includes('--config')
    ).toBe(false)
  })

  it.each([
    ['passed', { numPassedTests: 1 }],
    ['failed', { numFailedTests: 1 }],
    ['suite_error', { numFailedTestSuites: 1 }],
    ['none', {}],
    ['none', { numPassedTests: 2 }]
  ])('reads %s from a report', (expected, figures) => {
    // Act / Assert
    expect(outcomeOf(resultOf(figures))).toBe(expected)
  })

  it('reads a missing report as a suite error', () => {
    // Act / Assert
    expect(outcomeOf(resultOf(null))).toBe('suite_error')
  })
})

describe('proveEntry', () => {
  /**
   * Runs `proveEntry` over a temporary tree and fake effects.
   *
   * @param results - What each Jest run answers, in order.
   * @param source - The text of the file the patch applies to.
   * @returns The verdict and the runs that were asked for.
   */
  function prove(
    results: ReturnType<typeof resultOf>[],
    source = 'const guard = true'
  ): { verdict: ReturnType<typeof proveEntry>; asked: unknown[]; copy: string[] } {
    const asked: unknown[] = []
    const copy: string[] = []
    const verdict = proveEntry(FIRST, '/repo', {
      run: (run: unknown) => {
        asked.push(run)
        return results.shift() ?? resultOf(null)
      },
      copy: (_root: string, destination: string) => {
        copy.push(destination)
        mkdirSync(join(destination, 'src'))
        writeFileSync(join(destination, 'src', 'a.ts'), source)
      }
    })
    return { verdict, asked, copy }
  }

  it('proves an entry whose test passes as it is and fails without the mitigation', () => {
    // Act
    const { verdict, asked, copy } = prove([
      resultOf({ numPassedTests: 1 }),
      resultOf({ numFailedTests: 1 })
    ])

    // Assert
    expect(verdict).toStrictEqual({
      id: 'T1',
      isProven: true,
      detail: 'fails without the mitigation in src/a.ts'
    })
    expect(asked).toHaveLength(2)
    expect(asked[1]).toMatchObject({ configFile: 'jest.threats.config.ts' })
    expect(existsSync(copy[0] ?? '')).toBe(false)
  })

  it('refuses an entry whose test does not pass as it is, without copying anything', () => {
    // Act
    const { verdict, copy } = prove([resultOf({ numFailedTests: 1 })])

    // Assert
    expect(verdict.isProven).toBe(false)
    expect(verdict.detail).toBe('the named test does not pass as it is (failed)')
    expect(copy).toStrictEqual([])
  })

  it('refuses an entry whose test still passes without the mitigation', () => {
    // Act
    const { verdict } = prove([resultOf({ numPassedTests: 1 }), resultOf({ numPassedTests: 1 })])

    // Assert
    expect(verdict).toStrictEqual({
      id: 'T1',
      isProven: false,
      detail: 'STILL PASSES without the mitigation in src/a.ts'
    })
  })

  it('refuses a patch that breaks the suite instead of the test', () => {
    // Act
    const { verdict } = prove([
      resultOf({ numPassedTests: 1 }),
      resultOf({ numFailedTestSuites: 1 })
    ])

    // Assert
    expect(verdict.detail).toBe('the patch broke the suite instead of the test (suite_error)')
  })

  it('refuses a patch whose text is not in the file, and removes the copy', () => {
    // Act
    const { verdict, asked, copy } = prove([resultOf({ numPassedTests: 1 })], 'no guard here')

    // Assert
    expect(verdict.detail).toBe(
      'the patch could not be applied: the text to find occurs 0 times, not once'
    )
    expect(asked).toHaveLength(1)
    expect(existsSync(copy[0] ?? '')).toBe(false)
  })
})

describe('parseArguments', () => {
  it.each([
    [[], { rootDir: '.', only: undefined }],
    [['/repo'], { rootDir: '/repo', only: undefined }],
    [['/repo', '--only', 'T1,T7'], { rootDir: '/repo', only: ['T1', 'T7'] }],
    [['--only', 'T1', '/repo'], { rootDir: '/repo', only: ['T1'] }],
    [['--only', 'T1'], { rootDir: '.', only: ['T1'] }],
    [['/repo', '--only'], { rootDir: '/repo', only: [''] }]
  ])('reads %j', (args, expected) => {
    // Act / Assert
    expect(parseArguments(args)).toStrictEqual(expected)
  })
})

describe('proveMatrix', () => {
  /** Proves an entry without running anything. */
  const prove = (entry: { id: string }): { id: string; isProven: boolean; detail: string } => ({
    id: entry.id,
    isProven: true,
    detail: 'x'
  })

  /** Takes no turn of the event loop. */
  const yieldTurn = (): Promise<void> => Promise.resolve()

  it('answers a malformed matrix with one verdict that names every problem', async () => {
    // Act
    const verdicts = await proveMatrix(MATRIX.slice(0, 19), '/repo')

    // Assert
    expect(verdicts).toStrictEqual([
      {
        id: 'matrix',
        isProven: false,
        detail: 'expected 20 entries, found 19; T20 is missing'
      }
    ])
  })

  it('proves every entry, or only the ids asked for', async () => {
    // Act
    const all = await proveMatrix(MATRIX, '/repo', { prove, yieldTurn })
    const some = await proveMatrix(MATRIX, '/repo', { only: ['T3', 'T7'], prove, yieldTurn })

    // Assert
    expect(all).toHaveLength(20)
    expect(some.map(({ id }) => id)).toStrictEqual(['T3', 'T7'])
  })

  it.each([
    [['T21'], '--only names unknown threat(s): T21'],
    [['T3', 'T21', 'X'], '--only names unknown threat(s): T21, X'],
    [[''], '--only names no threat'],
    [[], '--only names no threat']
  ])('fails a selection that proves nothing it names: %j', async (only, detail) => {
    // Arrange
    let proven = 0
    const counting = (entry: { id: string }): { id: string; isProven: boolean; detail: string } => {
      proven += 1
      return prove(entry)
    }

    // Act
    const verdicts = await proveMatrix(MATRIX, '/repo', { only, prove: counting, yieldTurn })

    // Assert
    expect(verdicts).toStrictEqual([{ id: 'only', isProven: false, detail }])
    expect(proven).toBe(0)
  })

  it('stops before the next entry once a signal asked it to, with a failing verdict', async () => {
    // Arrange
    let calls = 0
    const shouldStop = (): boolean => calls >= 2
    const counting = (entry: { id: string }): { id: string; isProven: boolean; detail: string } => {
      calls += 1
      return prove(entry)
    }

    // Act
    const verdicts = await proveMatrix(MATRIX, '/repo', {
      prove: counting,
      shouldStop,
      yieldTurn
    })

    // Assert
    expect(verdicts).toStrictEqual([
      { id: 'T1', isProven: true, detail: 'x' },
      { id: 'T2', isProven: true, detail: 'x' },
      { id: 'stop', isProven: false, detail: 'interrupted before T3' }
    ])
  })

  it('lets a pending callback run before each entry by default', async () => {
    // Arrange: a callback queued before the run sets the stop flag on the next turn.
    let isStopped = false
    setImmediate(() => {
      isStopped = true
    })

    // Act
    const verdicts = await proveMatrix(MATRIX, '/repo', { prove, shouldStop: () => isStopped })

    // Assert
    expect(verdicts).toStrictEqual([
      { id: 'stop', isProven: false, detail: 'interrupted before T1' }
    ])
  })
})

describe('copyRepository and runJest', () => {
  /** The directories a test made. */
  const made: string[] = []

  afterEach(() => {
    for (const directory of made.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  /**
   * Makes a temporary directory the test removes afterwards.
   *
   * @returns Its path.
   */
  function scratch(): string {
    const directory = mkdtempSync(join(tmpdir(), 'threat-spec-'))
    made.push(directory)
    return directory
  }

  it('copies the sources, leaves out the repository and build directories and links node_modules', () => {
    // Arrange
    const root = scratch()
    const destination = scratch()
    for (const directory of ['src', 'node_modules', '.git', 'dist', 'reports', '.claude']) {
      mkdirSync(join(root, directory))
      writeFileSync(join(root, directory, 'file.txt'), directory)
    }
    writeFileSync(join(root, 'package.json'), '{}')

    // Act
    copyRepository(root, destination)

    // Assert
    expect(readFileSync(join(destination, 'src', 'file.txt'), 'utf8')).toBe('src')
    expect(readFileSync(join(destination, 'package.json'), 'utf8')).toBe('{}')
    expect(readFileSync(join(destination, 'node_modules', 'file.txt'), 'utf8')).toBe('node_modules')
    for (const left of ['.git', 'dist', 'reports', '.claude']) {
      expect(existsSync(join(destination, left))).toBe(false)
    }
  })

  /**
   * Writes a stand-in for Jest that records the arguments it got and writes a report.
   *
   * @param directory - The working directory of the run.
   * @param report - The text of the report, or `null` to write none.
   */
  function standInForJest(directory: string, report: string | null): void {
    const bin = join(directory, 'node_modules', 'jest', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(
      join(bin, 'jest.js'),
      `const fs = require('node:fs')
const out = process.argv.find((arg) => arg.startsWith('--outputFile=')).slice(13)
${report === null ? '' : `fs.writeFileSync(out, ${JSON.stringify(report)})`}
process.exit(${String(report === null ? 2 : 0)})
`
    )
  }

  it('runs Jest in a directory and reads the report it wrote', () => {
    // Arrange
    const directory = scratch()
    standInForJest(directory, '{"numPassedTests":1,"numFailedTests":0,"numFailedTestSuites":0}')

    // Act
    const result = runJest({ cwd: directory, testFile: 'a.spec.ts', testName: 'T1 x' })

    // Assert
    expect(result.status).toBe(0)
    expect(outcomeOf(result)).toBe('passed')
  })

  it('answers no report when Jest wrote none or wrote text that is not JSON', () => {
    // Arrange
    const silent = scratch()
    standInForJest(silent, null)
    const garbled = scratch()
    standInForJest(garbled, 'not json')

    // Act
    const results = [silent, garbled].map((cwd) =>
      runJest({ cwd, testFile: 'a.spec.ts', testName: 'T1 x' })
    )

    // Assert
    expect(results.map(({ report }) => report)).toStrictEqual([null, null])
    expect(results.map((result) => outcomeOf(result))).toStrictEqual(['suite_error', 'suite_error'])
  })
})
