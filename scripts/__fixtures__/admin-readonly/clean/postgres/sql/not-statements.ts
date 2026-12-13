/** Constants that are not strings, and a function, are not statements. */
export const LIMIT = 5
export const BUILT = `DELETE FROM ${'x'}`
export const GREETING = 'DROP everything'.length
export function build(): string {
  return 'UPDATE x'
}
