/**
 * Resolution of the admin options into the frozen object the service reads.
 *
 * Layer: configuration. Validation runs first, so a malformed option never reaches the merge.
 */
import { BUILT_IN_SENSITIVE_PATTERNS } from '../bymax-database-admin.constants'
import { DEFAULT_ADMIN_OPTIONS } from './default-admin-options'
import { validateAdminOptions } from './validate-admin-options'

import type {
  BymaxDatabaseAdminModuleOptions,
  ResolvedDatabaseAdminOptions
} from '../interfaces/database-admin-options.interface'

/**
 * Merges the built-in patterns with the application's.
 *
 * @param additional - The validated `additionalSensitivePatterns`.
 * @returns The built-in patterns first, then the application's, each lower-cased, without a
 *   duplicate (compared without regard to case).
 */
function mergePatterns(additional: readonly string[]): readonly string[] {
  const merged = new Set<string>(BUILT_IN_SENSITIVE_PATTERNS)
  for (const pattern of additional) {
    merged.add(pattern.toLowerCase())
  }
  return Object.freeze([...merged])
}

/**
 * Validates the admin options and applies the defaults.
 *
 * @param options - The options as given; omitted means none.
 * @returns Every bound present and the sensitive patterns merged, frozen at every depth.
 * @throws DatabaseException `database.invalid_options` when an option is malformed (see
 *   `validateAdminOptions`).
 */
export function resolveAdminOptions(
  options?: BymaxDatabaseAdminModuleOptions
): ResolvedDatabaseAdminOptions {
  validateAdminOptions(options)
  return Object.freeze({
    defaultLimit: options?.defaultLimit ?? DEFAULT_ADMIN_OPTIONS.defaultLimit,
    maxLimit: options?.maxLimit ?? DEFAULT_ADMIN_OPTIONS.maxLimit,
    readTimeoutMs: options?.readTimeoutMs ?? DEFAULT_ADMIN_OPTIONS.readTimeoutMs,
    deadlineGraceMs: options?.deadlineGraceMs ?? DEFAULT_ADMIN_OPTIONS.deadlineGraceMs,
    statementTextMaxLength:
      options?.statementTextMaxLength ?? DEFAULT_ADMIN_OPTIONS.statementTextMaxLength,
    clientLimit: options?.clientLimit ?? DEFAULT_ADMIN_OPTIONS.clientLimit,
    clientAddressLimit: options?.clientAddressLimit ?? DEFAULT_ADMIN_OPTIONS.clientAddressLimit,
    cacheTtlMs: options?.cacheTtlMs ?? DEFAULT_ADMIN_OPTIONS.cacheTtlMs,
    minCallsDefault: options?.minCallsDefault ?? DEFAULT_ADMIN_OPTIONS.minCallsDefault,
    sensitivePatterns: mergePatterns(options?.additionalSensitivePatterns ?? [])
  })
}
