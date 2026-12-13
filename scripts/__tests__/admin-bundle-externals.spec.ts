/**
 * Bundle tests for the `./admin` entry.
 *
 * Layer: unit (build contract).
 * Goal: the built `admin` bundle imports the core by package specifier and carries no definition
 * of the core's classes, so a consumer that loads both gets one copy of the classes and the
 * injection tokens.
 * Mocks: none. The entry is built with tsup's programmatic API into a temporary directory, so the
 * test does not depend on a previous `pnpm build`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The part of tsup's programmatic API the test calls. */
interface TsupApi {
  build: (options: Record<string, unknown>) => Promise<void>
}

/** What `tsup.config.ts` exports that the test reads. */
interface TsupConfigModule {
  ADMIN_ENTRY_OPTIONS: Record<string, unknown>
}

/**
 * Loads a module through a specifier the compiler does not resolve.
 *
 * The tsup release in use ships declarations that do not compile under `skipLibCheck: false`, so
 * the module is loaded at run time and typed here, by the part of it the test uses.
 *
 * @param specifier - The module specifier or absolute path.
 * @returns The module namespace.
 */
async function load(specifier: string): Promise<unknown> {
  return import(specifier)
}

/** The repository root. */
const ROOT = join(__dirname, '..', '..')

/**
 * Tells whether the bundle defines a class, in the two forms the bundler emits: a class
 * declaration, and a class expression assigned to a name, which a decorated class becomes.
 *
 * @param bundle - The text of the bundle.
 * @param name - The class name.
 * @returns `true` when the bundle holds a definition of the class.
 */
function defines(bundle: string, name: string): boolean {
  return bundle.includes(`class ${name} `) || bundle.includes(`${name} = class `)
}

describe('the built admin bundle', () => {
  let outDir = ''
  let output = ''

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'admin-bundle-'))
    const { build } = (await load('tsup')) as TsupApi
    const { ADMIN_ENTRY_OPTIONS } = (await load(join(ROOT, 'tsup.config.ts'))) as TsupConfigModule
    await build({
      ...ADMIN_ENTRY_OPTIONS,
      outDir,
      // The declarations are not under test and take the longest to emit.
      dts: false,
      // Options come from the object above, not from `tsup.config.ts`.
      config: false,
      silent: true
    })
    output = readFileSync(join(outDir, 'index.mjs'), 'utf8')
  }, 120_000)

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true })
  })

  /** The core is imported by its package specifier, not inlined and not reached relatively. */
  it('imports the core by package specifier', () => {
    // Arrange / Act / Assert
    expect(output).toMatch(/from\s+["']@bymax-one\/nest-database["']/)
    expect(output).not.toMatch(/from\s+["'][./]+\/server/)
  })

  /** The core's service and exception are not defined in the bundle. */
  it('contains no definition of the core classes', () => {
    // Arrange / Act / Assert
    expect(defines(output, 'DatabaseService')).toBe(false)
    expect(defines(output, 'DatabaseException')).toBe(false)
  })

  /** The admin service itself is defined in the bundle, so the pattern above can find a class. */
  it('defines the admin service', () => {
    // Arrange / Act / Assert
    expect(defines(output, 'DatabaseAdminService')).toBe(true)
  })
})
