/**
 * The threat matrix: one named test and one mitigation-removal patch for each threat of the
 * specification's threats table.
 *
 * Layer: test support, read by `scripts/check-threat-matrix.mjs` and by `threat-matrix.spec.ts`.
 * The file holds only syntax Node strips (interfaces and `as const` data), because the gate imports
 * it directly. A `find` text occurs exactly once in its file; a `replace` keeps the code compiling,
 * so that the named test, and not the compiler, is what fails.
 */

/** A patch that takes one mitigation out of a source file. */
export interface MitigationRemoval {
  /** The source file, relative to the repository root. */
  readonly file: string
  /** The exact text of the mitigation; it occurs once in the file. */
  readonly find: string
  /** What stands in its place. */
  readonly replace: string
}

/** One threat, the test that proves its mitigation and the patch that removes that mitigation. */
export interface ThreatEntry {
  /** `T1` to `T20`. */
  readonly id: string
  /** The threat as the specification's table names it. */
  readonly title: string
  /** The spec file that holds the test, relative to the repository root. */
  readonly testFile: string
  /** The full name of the test: its `describe` names, a space and its `it` name. */
  readonly testName: string
  /** The patch after which the test must fail. */
  readonly removal: MitigationRemoval
}

const STATEMENTS = 'test/security/threats.spec.ts'
const SERVICE = 'test/security/threats-service.spec.ts'
const SECRETS = 'test/security/secrets.spec.ts'

export const THREAT_MATRIX: readonly ThreatEntry[] = Object.freeze([
  {
    id: 'T1',
    title: 'SQL injection through an admin parameter',
    testFile: STATEMENTS,
    testName:
      'T1 SQL injection through an admin parameter sends only statement constants and carries every caller value as a bind value',
    removal: {
      file: 'src/postgres/reads/datasets.read.ts',
      find: '        DATASET_STATEMENTS[ownKey(DATASET_STATEMENTS, params.sortBy)],',
      replace:
        '        `${DATASET_STATEMENTS[ownKey(DATASET_STATEMENTS, params.sortBy)]} -- ${params.sortBy}`,'
    }
  },
  {
    id: 'T2',
    title: 'A caller runs arbitrary SQL',
    testFile: STATEMENTS,
    testName:
      'T2 A caller runs arbitrary SQL refuses an unknown property on every parameter object with database.invalid_query',
    removal: {
      file: 'src/admin/config/validate-read-params.ts',
      find: 'if (!allowed.includes(name)) {',
      replace: 'if (allowed.length < 0) {'
    }
  },
  {
    id: 'T3',
    title: 'Credential disclosure (connection string, password, host) in a response, log or metric',
    testFile: SECRETS,
    testName:
      'the secrets test: success keeps every sentinel out of every output of a healthy application',
    removal: {
      file: 'src/postgres/postgres-adapter.ts',
      find: 'isTlsEnabled: resolved.isTlsEnabled',
      replace: 'isTlsEnabled: resolved.isTlsEnabled,\n    ...resolved.application'
    }
  },
  {
    id: 'T4',
    title: 'Statement text leaks literal values',
    testFile: STATEMENTS,
    testName:
      'T4 Statement text leaks literal values returns an inline-constant operation with text null and possible_literal',
    removal: {
      file: 'src/postgres/reads/slow-operations.read.ts',
      find: 'if (hasPostgresConstant(text, isCut)) {',
      replace: 'if (hasPostgresConstant(text, isCut) && text.length < 0) {'
    }
  },
  {
    id: 'T5',
    title: 'The dashboard starves the application of connections',
    testFile: STATEMENTS,
    testName:
      'T5 The dashboard starves the application of connections serves every read from the admin pool while the application pool is exhausted',
    removal: {
      file: 'src/postgres/postgres-adapter.ts',
      find: '() => openPools(runtime).admin,',
      replace: '() => openPools(runtime).application,'
    }
  },
  {
    id: 'T6',
    title: 'A slow statistics read holds a connection or loads the server',
    testFile: STATEMENTS,
    testName:
      'T6 A slow statistics read holds a connection or loads the server releases the connection with the destroy flag past the client deadline',
    removal: {
      file: 'src/postgres/read-envelope.ts',
      find: 'giveBackClient(client, true)',
      replace: 'giveBackClient(client, false)'
    }
  },
  {
    id: 'T7',
    title: 'The admin surface is used to change the database',
    testFile: STATEMENTS,
    testName:
      'T7 The admin surface is used to change the database begins every read as BEGIN TRANSACTION READ ONLY and passes the read-only gate',
    removal: {
      file: 'src/postgres/sql/read-envelope.sql.ts',
      find: "export const READ_ENVELOPE_BEGIN = 'BEGIN TRANSACTION READ ONLY'",
      replace: "export const READ_ENVELOPE_BEGIN = 'BEGIN TRANSACTION'"
    }
  },
  {
    id: 'T8',
    title: 'The admin role reads application data',
    testFile: STATEMENTS,
    testName:
      'T8 The admin role reads application data names only pg_catalog relations and the extension views in every statement',
    removal: {
      file: 'src/postgres/sql/store-size.sql.ts',
      find: 'pg_catalog.pg_database_size(pg_catalog.current_database())::text AS total_bytes',
      replace: '(SELECT count(*) FROM public.orders)::text AS total_bytes'
    }
  },
  {
    id: 'T9',
    title: 'Client addresses of end users or of infrastructure are disclosed',
    testFile: STATEMENTS,
    testName:
      'T9 Client addresses of end users or of infrastructure are disclosed masks every address and reads none when clientLimit is zero',
    removal: {
      file: 'src/admin/utils/group-client-addresses.ts',
      find: 'const masked = maskClientAddress(address)',
      replace: 'const masked = maskClientAddress(address).length > 0 ? address : address'
    }
  },
  {
    id: 'T10',
    title: 'An unauthenticated caller reaches the reads',
    testFile: STATEMENTS,
    testName:
      'T10 An unauthenticated caller reaches the reads exports no controller or route handler and says it does not authenticate',
    removal: {
      file: 'src/admin/index.ts',
      find: "export { BymaxDatabaseAdminModule } from './bymax-database-admin.module'",
      replace:
        "import { Controller, Get } from '@nestjs/common'\n\n@Controller('database-admin')\nexport class DatabaseAdminController {\n  @Get()\n  list(): string {\n    return 'datasets'\n  }\n}\n\nexport { BymaxDatabaseAdminModule } from './bymax-database-admin.module'"
    }
  },
  {
    id: 'T11',
    title: 'A hostile schema name reaches statement text (the schema of `pg_stat_statements`)',
    testFile: SERVICE,
    testName:
      'T11 A hostile schema name reaches statement text refuses a schema outside the quote_ident shape and sends no statement completed with it',
    removal: {
      file: 'src/postgres/sql/slow-operations.sql.ts',
      find: '!QUOTED_SCHEMA.test(quotedSchema) ||',
      replace: "!QUOTED_SCHEMA.test('public') ||"
    }
  },
  {
    id: 'T12',
    title: 'Error messages aid reconnaissance',
    testFile: SERVICE,
    testName:
      'T12 Error messages aid reconnaissance builds an outage response from the closed set, without the driver message',
    removal: {
      file: 'src/server/outage/classify.ts',
      find: 'const exception = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, details, undefined, {',
      replace:
        'const exception = new DatabaseException(\n    DATABASE_ERROR_CODES.UNAVAILABLE,\n    { ...details, rule: String(error) },\n    undefined,\n    {'
    }
  },
  {
    id: 'T13',
    title: 'Metric cardinality explosion',
    testFile: SERVICE,
    testName:
      'T13 Metric cardinality explosion refuses a ninth connection and an invalid name, and scrapes only closed label sets',
    removal: {
      file: 'src/server/config/validate-options.ts',
      find: 'if (entries.length === 0 || entries.length > MAX_DATABASE_CONNECTIONS) {',
      replace: 'if (entries.length === 0) {'
    }
  },
  {
    id: 'T14',
    title: 'A tenant sees platform-wide statistics',
    testFile: SERVICE,
    testName:
      'T14 A tenant sees platform-wide statistics documents the surface as operator-only and accepts no tenant parameter',
    removal: {
      file: 'src/admin/services/database-admin.service.ts',
      find: "The surface is operator-only: every read describes a whole database, and no parameter narrows a\n * read to a tenant. It belongs behind the application's platform-administrator guard, never behind\n * a tenant-level one.",
      replace: 'Every read describes a whole database.'
    }
  },
  {
    id: 'T15',
    title: 'A third-party adapter breaks a guarantee',
    testFile: SERVICE,
    testName:
      'T15 A third-party adapter breaks a guarantee bounds, caps, masks and withholds what an adapter returns beyond its contract',
    removal: {
      file: 'src/admin/services/admin-read-runner.ts',
      find: 'return { items: isTruncated ? rows.slice(0, limit) : rows, isTruncated }',
      replace: 'return { items: rows, isTruncated }'
    }
  },
  {
    id: 'T16',
    title:
      'The cache serves a result to someone who should not see it, or keeps what a result would not show',
    testFile: SERVICE,
    testName:
      'T16 The cache serves a result to someone who should not see it stores only masked addresses and withheld texts',
    removal: {
      file: 'src/admin/services/admin-read-runner.ts',
      find: "return { ...base, status: 'ok', data: finish(outcome.data) }",
      replace:
        "return { ...base, status: 'ok', data: finish(outcome.data) && (outcome.data as unknown as TResult) }"
    }
  },
  {
    id: 'T17',
    title: 'A stale result hides an incident',
    testFile: SERVICE,
    testName:
      'T17 A stale result hides an incident does not store a rejection and reaches the adapter again',
    removal: {
      file: 'src/admin/cache/in-flight-reads.ts',
      find: 'this.#reads.delete(key)\n          }\n          throw error',
      replace: 'this.#reads.set(key, read)\n          }\n          throw error'
    }
  },
  {
    id: 'T18',
    title: 'An application-supplied pattern becomes an injection or a denial of service',
    testFile: SERVICE,
    testName:
      'T18 An application-supplied pattern becomes an injection or a denial of service matches patterns literally, sends none to the server and refuses a 51st',
    removal: {
      file: 'src/admin/utils/sensitive-patterns.ts',
      find: 'return patterns.some((pattern) => lowered.includes(pattern))',
      replace: 'return patterns.some((pattern) => new RegExp(pattern).test(lowered))'
    }
  },
  {
    id: 'T19',
    title: 'The monitoring role is over-privileged and nobody notices',
    testFile: SERVICE,
    testName:
      'T19 The monitoring role is over-privileged and nobody notices reports a superuser admin role from the server catalogs',
    removal: {
      file: 'src/admin/services/database-admin.service.ts',
      find: 'adminAccess: members.adminAccess,',
      replace: 'adminAccess: null,'
    }
  },
  {
    id: 'T20',
    title: 'A read runs past its deadline on the server and nobody notices',
    testFile: SERVICE,
    testName:
      'T20 A read runs past its deadline on the server and nobody notices reports a cancel that was not sent with its reason only, in the hook and in the scrape',
    removal: {
      file: 'src/postgres/read-envelope.ts',
      find: "      reportUnsentCancel(\n        context,\n        cancelOnServer(client, (): void => {\n          reportUnsentCancel(context, 'failed')\n        })\n      )",
      replace: '      cancelOnServer(client)'
    }
  },
  {
    id: 'T21',
    title: 'A statement that names a role reaches the response',
    testFile: SERVICE,
    testName:
      'T21 A statement that names a role reaches the response withholds a role-naming statement and keeps a query',
    removal: {
      file: 'src/postgres/reads/slow-operations.read.ts',
      find: 'if (!isQueryStatement(text) || namesPostgresRole(text)) {',
      replace: 'if (text.length === 0) {'
    }
  }
] as const satisfies readonly ThreatEntry[])
