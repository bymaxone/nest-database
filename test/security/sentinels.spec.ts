/**
 * Unit tests of the sentinel scanner.
 *
 * Layer: security support. The secrets test is only as strong as the scanner it relies on, so the
 * scanner is shown to find a sentinel in every kind of place an output can hold one, and to leave
 * alone the one place the application's process is trusted with.
 */
import { DatabaseException, DATABASE_ERROR_CODES } from '@bymax-one/nest-database'

import { SENTINEL_PASSWORD, findSentinels } from './sentinels'

/** The sentinel these specs plant. */
const SECRET = SENTINEL_PASSWORD

/** Finds the paths a planted value is found at. */
function pathsOf(value: unknown, options?: { isCauseIncluded?: boolean }): string[] {
  return findSentinels(value, [SECRET], options).map((finding) => finding.path)
}

describe('findSentinels', () => {
  /** A value that holds nothing. */
  it('finds nothing in a clean value', () => {
    // Scenario: strings, numbers, nulls and nesting without the sentinel.
    expect(pathsOf({ a: 'x', b: [1, null, { c: 'y' }], d: new Map([['k', 'v']]) })).toStrictEqual(
      []
    )
  })

  /** Every kind of container. */
  it.each([
    ['a string', SECRET, ['$']],
    ['an object member', { a: { b: `x${SECRET}y` } }, ['$.a.b']],
    ['an object key', { [SECRET]: 1 }, [`$.${SECRET}#key`]],
    ['an array element', ['ok', SECRET], ['$.1']],
    ['a map value', new Map([['k', SECRET]]), ['$[0].value']],
    ['a map key', new Map([[SECRET, 'v']]), ['$[0].key']],
    ['a set member', new Set([SECRET]), ['$[0]']]
  ])('finds a sentinel in %s', (_place, value, expected) => {
    // Scenario: the walk reaches strings, keys, arrays, maps and sets.
    expect(pathsOf(value)).toStrictEqual(expected)
  })

  /** Errors keep their members out of `Object.keys`. */
  it('finds a sentinel in the message of an error', () => {
    // Scenario: `message` is an own, non-enumerable property of an error.
    expect(pathsOf(new Error(`failed for ${SECRET}`))).toStrictEqual(['$.message'])
  })

  /** A non-enumerable member of an ordinary object. */
  it('finds a sentinel in a non-enumerable member', () => {
    // Scenario: a hidden property is still an output a debugger or `inspect` shows.
    const value = Object.defineProperty({}, 'hidden', { value: SECRET, enumerable: false })

    expect(pathsOf(value)).toStrictEqual(['$.hidden'])
  })

  /** A serialiser can produce text the object does not hold. */
  it('finds a sentinel that only `toJSON` produces', () => {
    // Scenario: JSON.stringify(value) would carry it although no member does.
    const value = { toJSON: (): unknown => ({ leaked: SECRET }) }

    expect(pathsOf(value)).toStrictEqual(['$.toJSON().leaked'])
  })

  /** The details and the response body of an exception. */
  it('finds a sentinel in the details and the response of an exception', () => {
    // Scenario: both are reached through own properties of the exception.
    const exception = new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, {
      rule: SECRET
    })

    const paths = pathsOf(exception)

    expect(paths).toContain('$.details.rule')
    expect(paths).toContain('$.response.error.details.rule')
  })

  /** The one place the application's process is trusted with. */
  it('skips `cause` unless asked, and reads it when asked', () => {
    // Scenario: §13.1: the original error is on `cause`, for the application's own logger.
    const exception = new DatabaseException(
      DATABASE_ERROR_CODES.UNAVAILABLE,
      undefined,
      undefined,
      {
        cause: new Error(SECRET)
      }
    )

    expect(pathsOf(exception)).toStrictEqual([])
    expect(pathsOf(exception, { isCauseIncluded: true }).length).toBeGreaterThan(0)
  })

  /** A cycle must not hang the walk. */
  it('walks a cycle once', () => {
    // Scenario: an object that holds itself.
    const value: Record<string, unknown> = { secret: SECRET }
    value.self = value

    expect(pathsOf(value)).toStrictEqual(['$.secret'])
  })

  /** Every sentinel is reported. */
  it('reports each sentinel of the list that occurs', () => {
    // Scenario: two sentinels in one string give two findings.
    const findings = findSentinels(`${SECRET} and other`, [SECRET, 'other', 'absent'])

    expect(findings.map((finding) => finding.sentinel)).toStrictEqual([SECRET, 'other'])
  })
})
