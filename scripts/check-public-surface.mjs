/**
 * Public-surface gate: what each subpath exports, how it is documented, what its callable surface
 * accepts and what the packed artifact declares.
 *
 * It reads the TypeScript sources through the compiler's type checker, from `src/<dir>/index.ts`
 * with the repository's own `paths`, so a subpath that imports the core by package specifier is
 * read the way a consumer reads it. It fails when:
 *
 * - a subpath exports a name its list lacks, or lacks a name its list holds. The lists below are
 *   transcribed from the specification's public API (section 3.3) and the task register of
 *   `docs/tasks/README.md` (rows 1.1 to 1.3 for `./shared`), never generated from the code under
 *   test. Values and types are one list: the gate reads names. The result shapes of the admin
 *   service are exported by both `./admin` and `./shared`, and the adapter description and the two
 *   pool option types by both the core and `./shared`; the lists say so;
 * - an exported symbol has no documentation comment, or an exported interface, class or type
 *   literal has a member that has none (a private member, a constructor and a symbol that a
 *   dependency declares are not asked for one);
 * - a function an application calls at run time (an exported function, or a public method of an
 *   exported class) takes a parameter, at any depth of its type, named for statement text, a
 *   filter, an identifier or a connection string. The principle binds the methods an application or
 *   a dashboard calls at run time. The closed allowlist {@link CONFIGURATION_ENTRY_POINTS} holds the
 *   configuration an application gives once at wiring; an entry point added to it needs a review
 *   note in the pull request;
 * - `package.json` exports `./mongodb` or `./mysql`, which are reserved and resolve to nothing;
 * - the packed tarball's `package.json` holds a dependency, or peers that differ from the
 *   specification's (section 19.2) in name, range or optional flag.
 *
 * Usage: `node scripts/check-public-surface.mjs [rootDir]`. Exits non-zero on a violation. Run it
 * after `pnpm build`, because the tarball it inspects is packed from the build output.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import ts from 'typescript'

import { relativePosix } from './sql-gate-support.mjs'

/** Names of the shared result types and constants the adapter contract carries (register rows 1.1 to 1.3). */
const SHARED_NAMES = Object.freeze([
  'DATABASE_ENGINES',
  'DatabaseEngine',
  'DATABASE_OUTAGE_REASONS',
  'DatabaseOutageReason',
  'DATABASE_EVENT_NAMES',
  'DatabaseEventName',
  'DATABASE_ACQUIRE_OUTCOMES',
  'DatabaseAcquireOutcome',
  'DATABASE_CANCEL_NOT_SENT_REASONS',
  'DatabaseCancelNotSentReason',
  'DATABASE_POOL_EVENT_NAMES',
  'DatabasePoolEventName',
  'DATABASE_ADMIN_READ_NAMES',
  'DatabaseAdminReadName',
  'DATABASE_ADMIN_READ_OUTCOMES',
  'DatabaseAdminReadOutcome',
  'SESSION_STATES',
  'SessionState',
  'DATASET_KINDS',
  'DatasetKind',
  'OPERATION_TEXT_WITHHELD_REASONS',
  'OperationTextWithheldReason',
  'DatabasePoolName',
  'DatabaseConnectionName',
  'DATABASE_ERROR_CODES',
  'DatabaseErrorCode',
  'DatabasePoolFigures',
  'DatabasePoolSnapshot',
  'DatabaseAcquireObservation',
  'DatabaseAdminReadObservation',
  'DatabasePoolTally',
  'DatabaseTallySnapshot',
  'StoreSize',
  'DatasetStats',
  'DatasetSortKey',
  'RawDatasets',
  'RawSessions',
  'SessionClientGroups',
  'SessionsByState',
  'AdminAccess',
  'SlowOperationSortKey',
  'SlowOperation',
  'RawSlowOperations',
  'SlowOperationSourceState',
  'AdminUnavailableReason',
  'AdminReadOutcome',
  'DatabaseCommonRead',
  'DatabaseCapabilities',
  'DatabaseEngineSectionDescriptor',
  'DatabasePoolOptions',
  'ResolvedDatabasePoolOptions',
  'DatabaseAdapterDescription',
  'AdminReadEnvelope',
  'DatasetListResult',
  'SlowOperationListResult',
  'DatabaseConnectionSummary',
  'DatabaseAdminBounds',
  'DatabaseAdminConfig'
])

/**
 * The subpaths: the directory under `src/`, the key of `package.json` `exports`, and every name the
 * entry exports.
 */
export const SUBPATHS = Object.freeze([
  {
    dir: 'server',
    subpath: '.',
    names: [
      'BymaxDatabaseModule',
      'DatabaseService',
      'DatabaseOutageInterceptor',
      'DatabaseException',
      'DATABASE_ERROR_CODES',
      'DATABASE_ERROR_MESSAGES',
      'DatabaseErrorCode',
      'BYMAX_DATABASE_OPTIONS',
      'BYMAX_DATABASE_EVENTS',
      'DATABASE_ADAPTER_CONTRACT_VERSION',
      'DEFAULT_DATABASE_CONNECTION',
      'MAX_DATABASE_CONNECTIONS',
      'validatePoolOptions',
      'BymaxDatabaseModuleAsyncOptions',
      'BymaxDatabaseModuleOptions',
      'DatabaseConnectionOptions',
      'DatabasePoolOptions',
      'ResolvedDatabasePoolOptions',
      'IDatabaseEvents',
      'DatabaseAdapterContext',
      'DatabaseAdapterDescription',
      'DatabaseCapabilities',
      'DatabaseCloseResult',
      'DatabaseEngineSectionDescriptor',
      'DatabaseReadContext',
      'IDatabaseAdapter',
      'IDatabaseAdapterObserver',
      'IDatabaseAdminReader',
      'DatabaseOutageClassifier',
      'DATABASE_ACQUIRE_OUTCOMES',
      'DATABASE_ADMIN_READ_NAMES',
      'DATABASE_ADMIN_READ_OUTCOMES',
      'DATABASE_CANCEL_NOT_SENT_REASONS',
      'DATABASE_ENGINES',
      'DATABASE_EVENT_NAMES',
      'DATABASE_OUTAGE_REASONS',
      'DATABASE_POOL_EVENT_NAMES',
      'AdminAccess',
      'AdminReadOutcome',
      'DatabaseAcquireObservation',
      'DatabaseAcquireOutcome',
      'DatabaseAdminReadName',
      'DatabaseAdminReadObservation',
      'DatabaseAdminReadOutcome',
      'DatabaseCancelNotSentReason',
      'DatabaseConnectionName',
      'DatabaseEngine',
      'DatabaseEventName',
      'DatabaseOutageReason',
      'DatabasePoolEventName',
      'DatabasePoolFigures',
      'DatabasePoolName',
      'DatabasePoolSnapshot',
      'DatabasePoolTally',
      'DatabaseTallySnapshot',
      'DatasetStats',
      'OperationTextWithheldReason',
      'SessionClientGroups',
      'SessionsByState',
      'SlowOperation',
      'SlowOperationSourceState',
      'StoreSize'
    ]
  },
  {
    dir: 'admin',
    subpath: './admin',
    names: [
      'BymaxDatabaseAdminModule',
      'DatabaseAdminService',
      'BUILT_IN_SENSITIVE_PATTERNS',
      'BYMAX_DATABASE_ADMIN_OPTIONS',
      'MAX_ADDITIONAL_SENSITIVE_PATTERNS',
      'MAX_ADMIN_CACHE_ENTRIES',
      'engineSectionKey',
      'EngineSectionKey',
      'BymaxDatabaseAdminModuleAsyncOptions',
      'BymaxDatabaseAdminModuleOptions',
      'AdminReadEnvelope',
      'DatabaseAdminBounds',
      'DatabaseAdminConfig',
      'DatabaseConnectionSummary',
      'DatasetListParams',
      'DatasetListResult',
      'EngineSectionParams',
      'SessionsParams',
      'SlowOperationListParams',
      'SlowOperationListResult',
      'StoreSizeParams'
    ]
  },
  {
    dir: 'observability',
    subpath: './observability',
    names: [
      'DatabaseHealthIndicator',
      'DATABASE_HEALTH_INDICATOR_NAME',
      'DatabasePoolMetrics',
      'DATABASE_ADMIN_CACHE_HITS_METRIC',
      'DATABASE_ADMIN_READS_METRIC',
      'DATABASE_LOG_EVENTS',
      'DATABASE_POOL_ACQUIRE_DURATION_METRIC',
      'DATABASE_POOL_CONNECTIONS_METRIC',
      'DATABASE_POOL_EVENTS_METRIC',
      'DATABASE_POOL_LIMIT_METRIC',
      'DATABASE_POOL_WAITING_METRIC'
    ]
  },
  {
    dir: 'postgres',
    subpath: './postgres',
    names: [
      'postgresAdapter',
      'parsePoolParametersFromUrl',
      'getPostgresPoolToken',
      'InjectPostgresPool',
      'providePostgresPool',
      'POSTGRES_SECTIONS',
      'PostgresAdapterOptions',
      'PostgresAdminOptions',
      'PostgresAdminRole',
      'PostgresBufferCacheSection',
      'PostgresDatabaseActivitySection',
      'PostgresServerSection',
      'PostgresVacuumEntry',
      'PostgresVacuumSection',
      'Pool',
      'PoolClient'
    ]
  },
  {
    dir: 'testing',
    subpath: './testing',
    names: [
      'ADAPTER_CONFORMANCE_CASES',
      'createFakeAdapter',
      'AdapterConformanceCase',
      'AdapterConformanceHarness',
      'FakeAdapterOptions'
    ]
  },
  { dir: 'shared', subpath: './shared', names: SHARED_NAMES }
])

/**
 * The functions that take configuration an application gives once at wiring. The principle that no
 * method accepts a connection string binds what is called at run time, so these are exempt; the
 * list is closed, and adding to it needs a review note in the pull request.
 */
export const CONFIGURATION_ENTRY_POINTS = Object.freeze([
  'postgresAdapter',
  'parsePoolParametersFromUrl'
])

/** Parameter and property names that would carry statement text, a filter, an identifier or a connection string. */
export const FORBIDDEN_NAMES = Object.freeze([
  'sql',
  'query',
  'statement',
  'command',
  'filter',
  'where',
  'identifier',
  'schema',
  'table',
  'column',
  'connectionString',
  'url',
  'dsn'
])

/** The subpaths the package reserves and does not export. */
export const RESERVED_SUBPATHS = Object.freeze(['./mongodb', './mysql'])

/** The peer dependencies the specification declares (section 19.2). */
export const EXPECTED_PEERS = Object.freeze({
  '@bymax-one/nest-core': '^1.8.0',
  '@nestjs/common': '^12.6.0',
  '@nestjs/core': '^12.6.0',
  '@prometheus-io/client': '^0.16.1',
  pg: '^8.23.0',
  'reflect-metadata': '^0.2.0',
  rxjs: '^7.0.0'
})

/** The peers the specification marks optional. */
export const EXPECTED_OPTIONAL_PEERS = Object.freeze([
  '@bymax-one/nest-core',
  '@prometheus-io/client',
  'pg'
])

/** How deep a parameter type is expanded. */
const MAX_TYPE_DEPTH = 8

/**
 * Builds the compiler program that reads a set of entry files.
 *
 * @param {string[]} entries - Absolute paths of the entry files.
 * @param {string} rootDir - The directory whose `tsconfig.json` supplies the options, when it has one.
 * @returns {ts.Program} The program.
 */
export function createProgram(entries, rootDir) {
  const configPath = ts.findConfigFile(rootDir, ts.sys.fileExists, 'tsconfig.json')
  const config =
    configPath === undefined ? undefined : ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed =
    config === undefined
      ? undefined
      : ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(configPath, '..'))
  return ts.createProgram(entries, { ...parsed?.options, noEmit: true, skipLibCheck: true })
}

/**
 * Reads what an entry file exports.
 *
 * @param {ts.Program} program - The program that holds the entry.
 * @param {string} entry - Absolute path of the entry file.
 * @returns {{ name: string, symbol: ts.Symbol }[]} One item per exported name, with the symbol that
 *   declares it (an alias is followed to its target).
 */
export function exportsOf(program, entry) {
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(entry)
  const module = source === undefined ? undefined : checker.getSymbolAtLocation(source)
  if (module === undefined) {
    return []
  }
  return checker.getExportsOfModule(module).map((exported) => ({
    name: exported.name,
    symbol: exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
  }))
}

/**
 * Compares the exported names of a subpath with its list.
 *
 * @param {string} subpath - The `package.json` key of the subpath.
 * @param {readonly string[]} actual - The names the entry exports.
 * @param {readonly string[]} expected - The names the list holds.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} One violation per extra and per
 *   missing name.
 */
export function checkExportList(subpath, actual, expected) {
  const extra = actual.filter((name) => !expected.includes(name))
  const missing = expected.filter((name) => !actual.includes(name))
  return [
    ...extra.map((symbol) => ({
      subpath,
      symbol,
      rule: 'exported but not in the list of the specification'
    })),
    ...missing.map((symbol) => ({
      subpath,
      symbol,
      rule: 'in the list of the specification but not exported'
    }))
  ]
}

/**
 * Names where a node is written.
 *
 * @param {ts.Node} node - A declaration or a member.
 * @param {string} rootDir - The repository root.
 * @returns {string} `path:line`, the path relative to the root.
 */
export function locationOf(node, rootDir) {
  const source = node.getSourceFile()
  const { line } = source.getLineAndCharacterOfPosition(node.getStart())
  return `${relativePosix(resolve(rootDir), source.fileName)}:${String(line + 1)}`
}

/**
 * Tells whether a node carries a documentation comment with text.
 *
 * @param {ts.Node} node - A declaration or a member.
 * @returns {boolean} `true` when a JSDoc block with a non-empty description is attached.
 */
export function hasDocumentation(node) {
  return ts.getJSDocCommentsAndTags(node).some((entry) => {
    if (!ts.isJSDoc(entry)) {
      return false
    }
    const { comment } = entry
    const text =
      typeof comment === 'string' ? comment : (comment ?? []).map((part) => part.text).join('')
    return text.trim() !== ''
  })
}

/**
 * Tells whether a class member is part of the class's public surface.
 *
 * @param {ts.ClassElement} member - A member of a class.
 * @returns {boolean} `false` for a constructor, a private or protected member and a `#` member.
 */
function isPublicMember(member) {
  if (ts.isConstructorDeclaration(member) || ts.isClassStaticBlockDeclaration(member)) {
    return false
  }
  if (member.name !== undefined && ts.isPrivateIdentifier(member.name)) {
    return false
  }
  const flags = ts.getCombinedModifierFlags(member)
  return (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) === 0
}

/**
 * Lists the members of a declaration that need a comment: the members of an interface, a class and
 * every type literal inside it.
 *
 * @param {ts.Declaration} declaration - An exported declaration.
 * @returns {{ name: string, nodes: ts.Node[] }[]} The members, grouped by container and name so that
 *   the accessors and overloads of one name count as one.
 */
function membersNeedingDocumentation(declaration) {
  const result = []
  const collect = (container, members) => {
    const groups = new Map()
    for (const member of members) {
      const name = member.name === undefined ? '<signature>' : member.name.getText()
      groups.set(name, [...(groups.get(name) ?? []), member])
    }
    const owner = ts.isTypeLiteralNode(container) ? 'type literal' : container.name?.getText()
    result.push(...[...groups].map(([name, nodes]) => ({ name: `${owner}.${name}`, nodes })))
  }
  const visit = (node) => {
    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      collect(node, node.members)
    } else if (ts.isClassDeclaration(node)) {
      collect(node, node.members.filter(isPublicMember))
    }
    ts.forEachChild(node, visit)
  }
  visit(declaration)
  return result
}

/**
 * Finds the exported symbols and the members that carry no documentation comment.
 *
 * @param {ts.Program} program - The program.
 * @param {string} subpath - The `package.json` key of the subpath.
 * @param {{ name: string, symbol: ts.Symbol }[]} exported - The exports of the entry.
 * @param {string} rootDir - The repository root, so a declaration of a dependency is skipped.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} One violation per undocumented
 *   export and member.
 */
export function checkDocumentation(program, subpath, exported, rootDir) {
  const owned = (declaration) => {
    const file = declaration.getSourceFile().fileName
    return file.startsWith(`${resolve(rootDir)}/`) && !file.includes('/node_modules/')
  }
  return exported.flatMap(({ name, symbol }) => {
    const declarations = (symbol.declarations ?? []).filter(owned)
    if (declarations.length === 0) {
      return []
    }
    const violations = []
    if (!declarations.some(hasDocumentation)) {
      violations.push({
        subpath,
        symbol: name,
        rule: 'has no documentation comment',
        at: locationOf(declarations[0], rootDir)
      })
    }
    for (const declaration of declarations) {
      for (const { name: member, nodes } of membersNeedingDocumentation(declaration)) {
        if (!nodes.some(hasDocumentation)) {
          violations.push({
            subpath,
            symbol: `${name}: ${member}`,
            rule: 'member has no documentation comment',
            at: locationOf(nodes[0], rootDir)
          })
        }
      }
    }
    return violations
  })
}

/**
 * Tells whether a declaration is written in the repository, not in a dependency or the library.
 *
 * @param {ts.Declaration} declaration - The declaration.
 * @param {string} rootDir - The repository root.
 * @returns {boolean} `true` for a file under the root and outside `node_modules`.
 */
function isDeclaredIn(declaration, rootDir) {
  const file = declaration.getSourceFile().fileName
  return file.startsWith(`${resolve(rootDir)}/`) && !file.includes('/node_modules/')
}

/**
 * Collects the names a parameter type carries, at every depth, that are forbidden.
 *
 * @param {ts.TypeChecker} checker - The type checker.
 * @param {ts.Type} type - A parameter's type.
 * @param {string} path - The path from the parameter, for the message.
 * @param {Set<ts.Type>} seen - The types on the way down, so a cycle ends.
 * @param {number} depth - How far down the walk is.
 * @param {string} rootDir - The repository root: only the types it declares are expanded.
 * @returns {string[]} The paths of the forbidden names found.
 */
function forbiddenIn(checker, type, path, seen, depth, rootDir) {
  if (depth > MAX_TYPE_DEPTH || seen.has(type)) {
    return []
  }
  if (type.isUnionOrIntersection()) {
    return type.types.flatMap((part) => forbiddenIn(checker, part, path, seen, depth + 1, rootDir))
  }
  const own = (type.getSymbol()?.declarations ?? []).some((declaration) =>
    isDeclaredIn(declaration, rootDir)
  )
  const isReference =
    (type.flags & ts.TypeFlags.Object) !== 0 && (type.objectFlags & ts.ObjectFlags.Reference) !== 0
  // The arguments of a generic: an array's element, `Promise<T>`, `Map<K, V>`, and the type a
  // utility alias such as `Readonly<T>`, `Partial<T>` or `Pick<T, K>` was written over.
  const elements = [
    ...(isReference ? checker.getTypeArguments(type) : []),
    ...(type.aliasTypeArguments ?? [])
  ]
  // A mapped type over literal keys (`Record<'where', string>`) declares its members nowhere: their
  // names are still checked, and their types expanded like those of a type of the repository.
  const properties = type
    .getProperties()
    .filter((property) => own || (property.declarations ?? []).length === 0)
  const next = new Set(seen).add(type)
  return [
    ...elements.flatMap((element) => forbiddenIn(checker, element, path, next, depth + 1, rootDir)),
    ...properties.flatMap((property) => {
      const here = `${path}.${property.name}`
      const declaration = property.valueDeclaration ?? property.declarations?.[0]
      const named = FORBIDDEN_NAMES.includes(property.name) ? [here] : []
      return declaration === undefined
        ? named
        : [
            ...named,
            ...forbiddenIn(
              checker,
              checker.getTypeOfSymbolAtLocation(property, declaration),
              here,
              next,
              depth + 1,
              rootDir
            )
          ]
    })
  ]
}

/**
 * Lists the callable symbols of an export: the function itself and the functions of an object of
 * the repository, or the public instance and static members of a class that can be called.
 *
 * @param {ts.TypeChecker} checker - The type checker.
 * @param {string} name - The exported name.
 * @param {ts.Symbol} symbol - The symbol that declares it.
 * @param {string} rootDir - The repository root: a member declared outside it is not the surface.
 * @returns {{ label: string, signatures: readonly ts.Signature[] }[]} The callables.
 */
function callablesOf(checker, name, symbol, rootDir) {
  const declaration = symbol.valueDeclaration
  if (declaration === undefined) {
    return []
  }
  const type = checker.getTypeOfSymbolAtLocation(symbol, declaration)
  if (!ts.isClassDeclaration(declaration)) {
    // A function, or an object of the repository whose members are functions: a method, or a
    // property holding one. The members a value inherits from a built-in, such as a string's, are
    // not the package's surface.
    return [
      { label: name, signatures: type.getCallSignatures() },
      ...callableMembersOf(checker, name, type.getProperties(), (member) =>
        isDeclaredIn(member, rootDir)
      )
    ]
  }
  // A class: its public instance members and its static ones, a method or a property holding a
  // function alike. The constructor's own signatures are construction, not a call.
  const isPublic = (member) => ts.isClassElement(member) && isPublicMember(member)
  return [
    ...callableMembersOf(
      checker,
      name,
      checker.getDeclaredTypeOfSymbol(symbol).getProperties(),
      isPublic
    ),
    ...callableMembersOf(
      checker,
      name,
      type.getProperties().filter((property) => property.name !== 'prototype'),
      isPublic
    )
  ]
}

/**
 * Lists the members of a value that can be called, with their signatures.
 *
 * @param {ts.TypeChecker} checker - The type checker.
 * @param {string} name - The exported name, the prefix of each label.
 * @param {readonly ts.Symbol[]} members - The members to look at.
 * @param {(member: ts.Declaration) => boolean} isIncluded - Whether a member's declaration belongs
 *   to the surface.
 * @returns {{ label: string, signatures: readonly ts.Signature[] }[]} One item per callable member.
 */
function callableMembersOf(checker, name, members, isIncluded) {
  return members.flatMap((member) => {
    const declaration = member.valueDeclaration
    if (declaration === undefined || !isIncluded(declaration)) {
      return []
    }
    const signatures = checker.getTypeOfSymbolAtLocation(member, declaration).getCallSignatures()
    return signatures.length === 0 ? [] : [{ label: `${name}.${member.name}`, signatures }]
  })
}

/**
 * Finds the parameters of the callable surface that could carry free-form text.
 *
 * @param {ts.Program} program - The program.
 * @param {string} subpath - The `package.json` key of the subpath.
 * @param {{ name: string, symbol: ts.Symbol }[]} exported - The exports of the entry.
 * @param {string} rootDir - The repository root.
 * @param {readonly string[]} [allowlist] - The configuration entry points that are exempt.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} One violation per forbidden name.
 */
export function checkFreeFormParameters(
  program,
  subpath,
  exported,
  rootDir,
  allowlist = CONFIGURATION_ENTRY_POINTS
) {
  const checker = program.getTypeChecker()
  return exported
    .filter(({ name }) => !allowlist.includes(name))
    .flatMap(({ name, symbol }) =>
      callablesOf(checker, name, symbol, rootDir).flatMap(({ label, signatures }) =>
        signatures.flatMap((signature) =>
          signature.getParameters().flatMap((parameter) => {
            const declaration = parameter.valueDeclaration
            const here = `${label}(${parameter.name})`
            const named = FORBIDDEN_NAMES.includes(parameter.name) ? [here] : []
            const inside =
              declaration === undefined
                ? []
                : forbiddenIn(
                    checker,
                    checker.getTypeOfSymbolAtLocation(parameter, declaration),
                    here,
                    new Set(),
                    0,
                    rootDir
                  )
            return [...named, ...inside].map((path) => ({
              subpath,
              symbol: path,
              rule: 'a parameter that could carry statement text, a filter, an identifier or a connection string'
            }))
          })
        )
      )
    )
}

/**
 * Checks that the package exports none of the reserved subpaths.
 *
 * @param {{ exports?: Record<string, unknown> }} manifest - The parsed `package.json`.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} One violation per reserved key.
 */
export function checkReservedSubpaths(manifest) {
  return RESERVED_SUBPATHS.filter((key) => Object.hasOwn(manifest.exports ?? {}, key)).map(
    (key) => ({
      subpath: key,
      symbol: key,
      rule: 'a reserved subpath is exported'
    })
  )
}

/**
 * Checks the manifest of the packed artifact against the specification.
 *
 * @param {{ dependencies?: Record<string, string>, peerDependencies?: Record<string, string>,
 *   peerDependenciesMeta?: Record<string, { optional?: boolean }> }} manifest - The tarball's
 *   `package.json`.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} One violation per difference.
 */
export function checkTarballManifest(manifest) {
  const violations = []
  const problem = (symbol, rule) => violations.push({ subpath: 'package', symbol, rule })
  if (Object.keys(manifest.dependencies ?? {}).length > 0) {
    problem('dependencies', `is not empty: ${Object.keys(manifest.dependencies).join(', ')}`)
  }
  const peers = manifest.peerDependencies ?? {}
  for (const [name, range] of Object.entries(EXPECTED_PEERS)) {
    if (peers[name] !== range) {
      problem(`peerDependencies.${name}`, `is ${String(peers[name])}, expected ${range}`)
    }
  }
  for (const name of Object.keys(peers).filter((name) => !Object.hasOwn(EXPECTED_PEERS, name))) {
    problem(`peerDependencies.${name}`, 'is not a peer of the specification')
  }
  const optional = Object.entries(manifest.peerDependenciesMeta ?? {})
    .filter(([, meta]) => meta.optional === true)
    .map(([name]) => name)
  for (const name of EXPECTED_OPTIONAL_PEERS.filter((name) => !optional.includes(name))) {
    problem(`peerDependenciesMeta.${name}`, 'is not marked optional')
  }
  for (const name of optional.filter((name) => !EXPECTED_OPTIONAL_PEERS.includes(name))) {
    problem(`peerDependenciesMeta.${name}`, 'is marked optional but the specification requires it')
  }
  return violations
}

/**
 * Packs the package into a temporary directory and reads the `package.json` inside the tarball.
 *
 * @param {string} rootDir - The repository root.
 * @returns {object} The parsed manifest of the tarball.
 * @throws {Error} When `pnpm pack` or `tar` fails.
 */
export function readPackedManifest(rootDir) {
  const scratch = mkdtempSync(join(tmpdir(), 'surface-pack-'))
  try {
    const pack = spawnSync('pnpm', ['pack', '--pack-destination', scratch], {
      cwd: rootDir,
      encoding: 'utf8'
    })
    if (pack.status !== 0) {
      throw new Error(`pnpm pack failed: ${pack.stderr}`)
    }
    const tarball = pack.stdout.trim().split('\n').at(-1) ?? ''
    const extract = spawnSync(
      'tar',
      ['-xzOf', join(scratch, tarball.split('/').at(-1) ?? tarball), 'package/package.json'],
      {
        encoding: 'utf8'
      }
    )
    if (extract.status !== 0) {
      throw new Error(`tar failed: ${extract.stderr}`)
    }
    return JSON.parse(extract.stdout)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Checks the sources of every subpath.
 *
 * @param {string} rootDir - The repository root.
 * @param {{ subpaths?: typeof SUBPATHS, allowlist?: readonly string[] }} [options] - The lists to
 *   check against, replaceable in a test.
 * @returns {{ subpath: string, symbol: string, rule: string }[]} Every violation.
 */
export function scanSources(
  rootDir,
  { subpaths = SUBPATHS, allowlist = CONFIGURATION_ENTRY_POINTS } = {}
) {
  const root = resolve(rootDir)
  const entries = subpaths.map(({ dir }) => join(root, 'src', dir, 'index.ts'))
  const program = createProgram(entries, root)
  return subpaths.flatMap(({ dir, subpath, names }) => {
    const exported = exportsOf(program, join(root, 'src', dir, 'index.ts'))
    return [
      ...checkExportList(
        subpath,
        exported.map(({ name }) => name),
        names
      ),
      ...checkDocumentation(program, subpath, exported, root),
      ...checkFreeFormParameters(program, subpath, exported, root, allowlist)
    ]
  })
}

/**
 * Runs the gate and prints every violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when there is no violation, 1 otherwise.
 */
export function run(rootDir) {
  const root = resolve(rootDir)
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const violations = [
    ...scanSources(root),
    ...checkReservedSubpaths(manifest),
    ...checkTarballManifest(readPackedManifest(root))
  ]
  for (const { subpath, symbol, rule, at } of violations) {
    console.error(`${at === undefined ? '' : `${at}: `}${subpath}: ${symbol}: ${rule}`)
  }
  console.log(
    `check-public-surface: ${String(SUBPATHS.length)} subpath(s) and the packed manifest checked, ${String(violations.length)} violation(s)`
  )
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
