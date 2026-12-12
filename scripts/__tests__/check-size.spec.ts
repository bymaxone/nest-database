/**
 * Unit tests for the size gate.
 *
 * Layer: unit (gate script).
 * Goal: the gate measures a bundle in KiB brotli, passes within budget, fails over budget and on a
 * missing bundle, and rethrows any other read error.
 * Mocks: none; fixtures are files in a temporary directory.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BUDGETS_KIB, checkSizes, measureBrotliKib, run } from '../check-size.mjs'

/** Writes a bundle file of the given content under `<dist>/<name>/index.mjs`. */
function writeBundle(dist: string, name: string, content: Buffer | string): void {
  mkdirSync(join(dist, name), { recursive: true })
  writeFileSync(join(dist, name, 'index.mjs'), content)
}

describe('check-size', () => {
  let dist = ''

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'check-size-'))
  })

  afterEach(() => {
    rmSync(dist, { recursive: true, force: true })
  })

  /**
   * Budget table.
   *
   * The table has exactly the six published subpaths and none of the reserved ones.
   */
  it('budgets the six published subpaths and no reserved one', () => {
    // Arrange / Act
    const names = Object.keys(BUDGETS_KIB).sort()

    // Assert
    expect(names).toEqual(['admin', 'observability', 'postgres', 'server', 'shared', 'testing'])
  })

  /**
   * Measurement.
   *
   * Incompressible bytes stay near their raw size, so 4 KiB of random data measures about 4 KiB.
   */
  it('measures the brotli size in KiB', () => {
    // Arrange
    writeBundle(dist, 'x', randomBytes(4096))

    // Act
    const kib = measureBrotliKib(join(dist, 'x', 'index.mjs'))

    // Assert
    expect(kib).toBeGreaterThan(3.9)
    expect(kib).toBeLessThan(4.2)
  })

  /**
   * Over-budget failure.
   *
   * A bundle larger than its budget is reported as not within budget and the run exits 1.
   */
  it('fails when a bundle exceeds its budget', () => {
    // Arrange
    writeBundle(dist, 'shared', randomBytes(4096))
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)

    // Act
    const rows = checkSizes(dist, { shared: 3 })
    const code = run(dist)

    // Assert
    expect(rows).toEqual([expect.objectContaining({ name: 'shared', budget: 3, isWithin: false })])
    expect(code).toBe(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('FAIL'))
  })

  /**
   * Within-budget pass.
   *
   * A small bundle for every budgeted subpath passes and the run exits 0.
   */
  it('passes when every bundle is within budget', () => {
    // Arrange
    for (const name of Object.keys(BUDGETS_KIB)) {
      writeBundle(dist, name, 'export {}\n')
    }
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)

    // Act
    const code = run(dist)

    // Assert
    expect(code).toBe(0)
    expect(log).toHaveBeenCalledTimes(Object.keys(BUDGETS_KIB).length)
  })

  /**
   * Missing bundle.
   *
   * A bundle that was not built fails the gate with no size, rather than passing silently.
   */
  it('fails on a missing bundle', () => {
    // Arrange / Act
    const rows = checkSizes(dist, { server: 16 })

    // Assert
    expect(rows).toEqual([{ name: 'server', kib: null, budget: 16, isWithin: false }])
  })

  /**
   * Unexpected read error.
   *
   * Only a missing file is a verdict; any other failure to read a bundle is rethrown.
   */
  it('rethrows an error other than a missing file', () => {
    // Arrange: a directory where the bundle file should be
    mkdirSync(join(dist, 'server', 'index.mjs'), { recursive: true })

    // Act / Assert
    expect(() => checkSizes(dist, { server: 16 })).toThrow()
  })
})
