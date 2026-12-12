/**
 * End-to-end Jest configuration.
 *
 * Kept apart from the unit configuration so the coverage thresholds of the unit suite never
 * apply to a run against a real database. The suites live under `test/e2e/` and run in band: they
 * share containers.
 */
import type { Config } from 'jest'

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  // The suites live under `test/e2e/`; the root is `test/` so the run is valid before the first
  // suite exists.
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.e2e-spec.ts'],
  moduleFileExtensions: ['ts', 'mjs', 'js', 'json'],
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
  testTimeout: 120_000,
  maxWorkers: 1,
  clearMocks: true,
  restoreMocks: true,
  // No end-to-end suite exists until the first database phase; this flag is removed with it, so
  // that afterwards a pattern matching nothing fails the run.
  passWithNoTests: true
}

export default config
