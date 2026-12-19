/**
 * The audited casts of the `pg` doubles.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). A double
 * models the part of `pg` a read uses, so it is not assignable to the driver's `Pool` or
 * `PoolClient`, and the real classes are not assignable to the double. Each conversion between them
 * is written once here, as a single assertion from `unknown`, instead of at every use.
 */
import type { ClientDouble, PoolDouble } from '../doubles/pg.double'
import type { Pool, PoolClient } from 'pg'

/** A pool double, handed to code that takes the driver's `Pool`. */
export function asPool(double: unknown): Pool {
  return double as Pool
}

/** A client double, handed to code that takes the driver's `PoolClient`. */
export function asPoolClient(double: unknown): PoolClient {
  return double as PoolClient
}

/** A pool the code under test holds, read back as the double that built it. */
export function asPoolDouble(pool: unknown): PoolDouble {
  return pool as PoolDouble
}

/** A client the code under test holds, read back as the double that built it. */
export function asClientDouble(client: unknown): ClientDouble {
  return client as ClientDouble
}

/**
 * A stand-in that models only the members a spec uses, handed to code that takes the full type `T`.
 * Use it where the value is a valid stand-in; a value the type forbids on purpose is a double
 * assertion at its own site, with the reason beside it.
 */
export function asDouble<T>(value: unknown): T {
  return value as T
}
