/**
 * Type-level test: the six package specifiers resolve through the `paths` of the compiler
 * configuration, so a type test imports the library the way a consumer does.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type * as Core from '@bymax-one/nest-database'
import type * as Admin from '@bymax-one/nest-database/admin'
import type * as Observability from '@bymax-one/nest-database/observability'
import type * as Postgres from '@bymax-one/nest-database/postgres'
import type * as Shared from '@bymax-one/nest-database/shared'
import type * as Testing from '@bymax-one/nest-database/testing'

/** The module namespace type of every published entry, in the order of the exports map. */
export type EntryNamespaces = [
  typeof Core,
  typeof Admin,
  typeof Observability,
  typeof Postgres,
  typeof Testing,
  typeof Shared
]
