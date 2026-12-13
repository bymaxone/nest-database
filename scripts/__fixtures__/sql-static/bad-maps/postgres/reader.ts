/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { OUTSIDE_MAP } from './maps'
import {
  FROZEN_TWICE,
  LIST,
  NOT_FROZEN,
  WITH_CALL,
  WITH_COMPUTED,
  WITH_INLINE,
  WITH_LET,
  WITH_METHOD,
  WITH_OUTSIDE,
  WITH_SHORTHAND_VARIABLE,
  WITH_SPREAD,
  WITH_SUBSTITUTION,
  WITH_VARIABLE
} from './sql/maps'

declare function getMap(): Readonly<Record<string, string>>

/** One access per way a map can be unacceptable. */
export async function run(client: Queryable, key: string): Promise<void> {
  await client.query(NOT_FROZEN[key]) // violation: map-not-frozen
  await client.query(LIST[0]) // violation: map-not-frozen
  await client.query(FROZEN_TWICE[key]) // violation: map-not-frozen
  await client.query(WITH_SUBSTITUTION[key]) // violation: map-value-not-constant
  await client.query(WITH_CALL[key]) // violation: map-value-not-constant
  await client.query(WITH_SPREAD[key]) // violation: map-value-not-constant
  await client.query(WITH_COMPUTED[key]) // violation: map-value-not-constant
  await client.query(WITH_METHOD[key]) // violation: map-value-not-constant
  await client.query(WITH_VARIABLE[key]) // violation: map-value-not-constant
  await client.query(WITH_INLINE[key]) // violation: map-value-not-constant
  await client.query(WITH_LET[key]) // violation: map-value-not-constant
  await client.query(WITH_OUTSIDE[key]) // violation: map-value-not-constant
  await client.query(WITH_SHORTHAND_VARIABLE[key]) // violation: map-value-not-constant
  await client.query(OUTSIDE_MAP[key]) // violation: map-outside-sql
  await client.query(getMap()[key]) // violation: not-constant
  const text = NOT_FROZEN[key] // violation: computed-member
  await client.query(text) // violation: not-module-constant
}
