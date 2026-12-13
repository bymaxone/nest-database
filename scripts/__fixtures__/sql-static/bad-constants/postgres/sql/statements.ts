export let MUTABLE = 'SELECT 1'
export var LEGACY = 'SELECT 1'
export const NOT_TEXT = 5
export const SUBSTITUTED = `SELECT ${1}`
export const CONCATENATED = 'SELECT ' + '1'

/** A function is not a constant. */
export function build(): string {
  return 'SELECT 1'
}
