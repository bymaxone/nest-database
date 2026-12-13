/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { OUTSIDE } from '../helpers'
import { A, B } from './statements'

declare function build(): string
declare const OTHER: Readonly<Record<string, string>>
declare const KEY: string

const computed = build()
let mutable = 'SELECT 1'

export const NOT_FROZEN = { a: A, b: B }
export const LIST = ['SELECT 1']
export const WITH_SUBSTITUTION = Object.freeze({ a: A, b: `SELECT ${B}` })
export const WITH_CALL = Object.freeze({ a: A, b: build() })
export const WITH_SPREAD = Object.freeze({ ...OTHER })
export const WITH_COMPUTED = Object.freeze({ [KEY]: A }) // violation: computed-member
export const WITH_METHOD = Object.freeze({
  a: A,
  b() {
    return B
  }
})
export const WITH_VARIABLE = Object.freeze({ a: A, b: computed })
export const WITH_INLINE = Object.freeze({ a: 'SELECT 1' })
export const WITH_LET = Object.freeze({ a: mutable })
export const WITH_OUTSIDE = Object.freeze({ a: OUTSIDE })
export const WITH_SHORTHAND_VARIABLE = Object.freeze({ computed })
export const FROZEN_TWICE = Object.freeze(Object.freeze({ a: A }))
const PRIVATE = Object.freeze({ a: A })

/** A map read inside its own file without being exported. */
export async function readPrivate(client: Queryable, key: 'a'): Promise<void> {
  await client.query(PRIVATE[key]) // violation: map-not-exported
}
