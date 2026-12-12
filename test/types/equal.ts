/**
 * Compile-time assertion helpers shared by the type tests.
 *
 * Layer: type test helper (compiled by `pnpm test:types`, never run).
 */

/** `true` when `A` and `B` are the same type, `false` otherwise. */
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/** Fails to compile unless `T` is `true`. */
export type Expect<T extends true> = T

/** `true` when `A` is assignable to `B`. */
export type Assignable<A, B> = [A] extends [B] ? true : false

/** `true` when `A` is not assignable to `B`. */
export type NotAssignable<A, B> = [A] extends [B] ? false : true
