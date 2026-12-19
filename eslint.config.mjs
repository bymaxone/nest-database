/**
 * ESLint flat configuration.
 *
 * Turns the repository rules into errors: no `any`, no inline configuration or suppression
 * comment, no relative reach into `src/server/` from another subpath, no `process.env` under
 * `src/`, one import order, and boolean identifiers named as predicates.
 *
 * Run with `--max-warnings 0`: with `noInlineConfig` an `eslint-disable` comment is reported as
 * a warning, and a warning must still fail the gate.
 */
import js from '@eslint/js'
import prettierConfig from 'eslint-config-prettier'
import importX from 'eslint-plugin-import-x'
import security from 'eslint-plugin-security'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const BOOLEAN_PREFIXES = ['is', 'has', 'should', 'can']

const CORE_RELATIVE_IMPORT = {
  regex: '^\\.\\./(.*/)?server(/.*)?$',
  message:
    'Import the core by its package specifier (@bymax-one/nest-database), never by a relative path: the published bundles must share one copy of its classes and tokens.'
}

const BANNED_CRYPTO_IMPORTS = [
  { name: 'crypto', message: "Use 'node:crypto' with the node: prefix instead." },
  { name: 'bcrypt', message: 'Use node:crypto scrypt instead.' },
  { name: 'argon2', message: 'Use node:crypto scrypt instead.' },
  { name: 'uuid', message: 'Use crypto.randomUUID() from node:crypto instead.' },
  { name: 'nanoid', message: 'Use crypto.randomBytes() from node:crypto instead.' },
  { name: 'crypto-js', message: 'Use node:crypto instead.' }
]

const ADAPTER_AND_EXTENSION_FILES = [
  'src/admin/**/*.ts',
  'src/observability/**/*.ts',
  'src/postgres/**/*.ts',
  'src/testing/**/*.ts'
]

/** The rules of the gate scripts, which carry no type information. */
const SCRIPT_RULES = {
  ...security.configs.recommended.rules,
  'security/detect-object-injection': 'off',
  'security/detect-non-literal-fs-filename': 'off',
  'no-eval': 'error',
  'no-new-func': 'error',
  'no-restricted-imports': ['error', { paths: BANNED_CRYPTO_IMPORTS }]
}

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'reports/**',
      '.stryker-tmp/**',
      'scripts/__fixtures__/**',
      'scripts/check-dist-fresh.mjs',
      'scripts/check-dist-fresh.test.mjs',
      'scripts/check-double-assertions.mjs',
      'scripts/check-file-length.mjs',
      'scripts/check-function-length.mjs',
      'scripts/function-length-key.mjs',
      'scripts/check-spec-headers.mjs',
      'scripts/check-suppressions-baseline.mjs',
      'scripts/check-suppressions-baseline.test.mjs',
      'scripts/check-trufflehog-version.mjs',
      'scripts/check-trufflehog-version.test.mjs',
      'scripts/commitlint-no-ai-attribution.cjs',
      'scripts/git-env-isolation.test.mjs',
      'scripts/published-surface-links.mjs',
      'src/check-double-assertions.spec.ts',
      'src/check-file-length.spec.ts',
      'src/check-function-length.baseline.spec.ts',
      'src/check-function-length.key.spec.ts',
      'src/check-function-length.spec.ts',
      'src/check-spec-headers.spec.ts',
      'src/stryker-scope.spec.ts',
      'src/stryker-scope.types.ts'
    ]
  },

  // No `eslint-disable` or `/* eslint ... */` comment can change a rule: configuration lives in
  // this file only.
  {
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: 'error'
    }
  },

  js.configs.recommended,

  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.ts'],
    extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      },
      globals: { ...globals.node }
    },
    plugins: { 'import-x': importX, security },
    settings: {
      'import-x/resolver': {
        typescript: { project: './tsconfig.json', noWarnOnMultipleProjects: true },
        node: { extensions: ['.js', '.mjs', '.ts'] }
      }
    },
    rules: {
      ...security.configs.recommended.rules,
      // Flags every computed member access and cannot tell an own key from an inherited one;
      // the controls are `Object.hasOwn`, `Map` and null-prototype objects, held by specs.
      'security/detect-object-injection': 'off',

      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': true,
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': true
        }
      ],
      '@typescript-eslint/no-non-null-assertion': 'error',
      // A NestJS module is an empty class carrying its metadata in a decorator.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      '@typescript-eslint/explicit-function-return-type': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' }
      ],
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: ['variable', 'parameter', 'classProperty'],
          types: ['boolean'],
          format: ['PascalCase'],
          prefix: BOOLEAN_PREFIXES
        }
      ],

      'no-console': 'error',
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'no-restricted-imports': ['error', { paths: BANNED_CRYPTO_IMPORTS }],

      // Import order: node: builtins, external, internal (the package specifiers), relative,
      // then type-only imports.
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'type'],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true }
        }
      ],
      'import-x/no-cycle': 'error',
      'import-x/no-self-import': 'error'
    }
  },

  // The specification fixes `handle<THandle = unknown>(name?): THandle`: the type parameter is the
  // caller's claim about what the adapter's handle is, so it cannot appear twice.
  {
    files: ['src/server/services/database.service.ts'],
    rules: { '@typescript-eslint/no-unnecessary-type-parameters': 'off' }
  },

  // `asDouble<T>` is the caller's claim about what a stand-in is, so its type parameter cannot
  // appear twice.
  {
    files: ['test/support/casts.ts'],
    rules: { '@typescript-eslint/no-unnecessary-type-parameters': 'off' }
  },

  // The library reads no environment variable: everything comes through the module options.
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: 'The library reads no environment variable; take the value from the options.'
        }
      ]
    }
  },

  // A subpath other than the core imports the core by its package specifier.
  {
    files: ADAPTER_AND_EXTENSION_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: BANNED_CRYPTO_IMPORTS, patterns: [CORE_RELATIVE_IMPORT] }
      ]
    }
  },

  // Specs: Jest globals, and the same strictness for type safety. Tests read their fixtures from
  // disk by design; library code under `src/` must not touch the file system.
  {
    files: ['**/*.spec.ts'],
    languageOptions: { globals: { ...globals.jest } },
    rules: { 'security/detect-non-literal-fs-filename': 'off' }
  },

  // Type tests compare types with the standard identity helper, whose type parameter appears once
  // by construction.
  {
    files: ['test/types/**/*.ts'],
    rules: { '@typescript-eslint/no-unnecessary-type-parameters': 'off' }
  },

  // Gate scripts walk the tree they are given, so their file paths are computed by design.
  {
    files: ['scripts/**/*.ts'],
    rules: { 'security/detect-non-literal-fs-filename': 'off' }
  },

  // Gate scripts: plain ECMAScript modules, no type information.
  {
    files: ['scripts/**/*.mjs', 'scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node }
    },
    plugins: { security },
    rules: SCRIPT_RULES
  },

  // The CommonJS consumer of the smoke test: it proves that a CommonJS application can load the
  // package, so it is a CommonJS file on purpose.
  {
    files: ['scripts/**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: { ...globals.node }
    },
    plugins: { security },
    rules: SCRIPT_RULES
  },

  // Prettier owns formatting; this entry disables every conflicting rule and stays last.
  prettierConfig
)
