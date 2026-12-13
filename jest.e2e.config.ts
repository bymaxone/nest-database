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
  roots: ['<rootDir>/test/e2e'],
  testMatch: ['**/*.e2e-spec.ts'],
  // Pins the reaper image Testcontainers would otherwise pull by tag.
  setupFiles: ['<rootDir>/test/e2e/support/pin-reaper-image.ts'],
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
  // A suite's `beforeAll` carries its own, larger timeout for an image pull; a test is bounded here.
  testTimeout: 120_000,
  maxWorkers: 1,
  clearMocks: true,
  restoreMocks: true,
  // A pattern that matches nothing fails the run instead of passing it.
  passWithNoTests: false
}

export default config
