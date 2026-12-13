/**
 * Unit-test Jest configuration.
 *
 * Specs live beside the source under `src/` and, for the gate scripts, under
 * `scripts/__tests__/`. Coverage is 100% on all four axes over every source file: specs and
 * declaration files are the only exclusions.
 *
 * NestJS 12 ships ECMAScript modules only, so every script and the Stryker runner start Node
 * with `--experimental-vm-modules`; the specs themselves compile to CommonJS and `require()`
 * those modules.
 */
import type { Config } from 'jest'

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  // `test/support` holds the helpers the specs import and `test/doubles` the hand-written double of
  // the driver, with its own spec, and `test/security` the secrets test and the threat matrix. All are roots so that the mutation runner, which selects the
  // specs related to a mutated file, follows an import through them.
  roots: [
    '<rootDir>/src',
    '<rootDir>/scripts/__tests__',
    '<rootDir>/test/support',
    '<rootDir>/test/doubles',
    '<rootDir>/test/security'
  ],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'mjs', 'js', 'json'],
  // The package specifiers resolve to the sources, so a spec imports the library the way a
  // consumer does and cannot drift from the `paths` of tsconfig.json.
  moduleNameMapper: {
    '^@bymax-one/nest-database$': '<rootDir>/src/server/index.ts',
    '^@bymax-one/nest-database/admin$': '<rootDir>/src/admin/index.ts',
    '^@bymax-one/nest-database/observability$': '<rootDir>/src/observability/index.ts',
    '^@bymax-one/nest-database/postgres$': '<rootDir>/src/postgres/index.ts',
    '^@bymax-one/nest-database/testing$': '<rootDir>/src/testing/index.ts',
    '^@bymax-one/nest-database/shared$': '<rootDir>/src/shared/index.ts'
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json' }]
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.spec.ts', '!src/**/*.d.ts'],
  coverageThreshold: {
    global: { statements: 100, branches: 100, functions: 100, lines: 100 }
  },
  coverageReporters: ['text', 'lcov'],
  coverageDirectory: '<rootDir>/coverage',
  maxWorkers: '50%',
  clearMocks: true,
  restoreMocks: true,
  // A `testMatch` that matches nothing fails the run instead of passing it.
  passWithNoTests: false
}

export default config
