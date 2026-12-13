/**
 * The masking of a client address.
 *
 * Layer: utility. Any client address that leaves the admin service is masked by this rule: an IPv4
 * address keeps its first three octets, an IPv6 address keeps its first three groups (a /48), an
 * IPv4-mapped IPv6 address is masked as IPv4, and anything unparseable becomes `x`, so that nothing
 * of an unrecognised value is returned. Parsing uses `node:net` only: no dependency, and no regular
 * expression that could backtrack on a long input.
 */
import { isIPv4, isIPv6 } from 'node:net'

/** The mask that replaces what is not kept. */
const MASK = 'x'

/** The prefix of an IPv4-mapped IPv6 address, in lower case. */
const MAPPED_PREFIX = '::ffff:'

/** The number of groups of an IPv6 address. */
const IPV6_GROUPS = 8

/** The number of groups an IPv6 mask keeps. */
const KEPT_GROUPS = 3

/**
 * Masks an IPv4 address that `isIPv4` accepted.
 *
 * @param address - A valid dotted-quad address.
 * @returns The first three octets followed by `.x`.
 */
function maskIpv4(address: string): string {
  return `${address.split('.').slice(0, 3).join('.')}.${MASK}`
}

/**
 * Lists the groups of one side of a `::`.
 *
 * @param side - The text on one side of the `::`, possibly empty.
 * @returns Its groups as written; an embedded dotted quad stays one entry.
 */
function groupsOf(side: string | undefined): string[] {
  return side === undefined || side === '' ? [] : side.split(':')
}

/**
 * Expands the address that `isIPv6` accepted far enough to read its first groups.
 *
 * @param address - A valid IPv6 address with no zone.
 * @returns The groups with the `::` filled in with zero groups. An embedded dotted quad is the last
 *   entry and stands for two groups, so it takes one slot less; it is never among the groups kept.
 */
function expandGroups(address: string): string[] {
  const [head, tail] = address.split('::')
  const left = groupsOf(head)
  const right = groupsOf(tail)
  const quadSlots = address.includes('.') ? 1 : 0
  const missing = IPV6_GROUPS - quadSlots - left.length - right.length
  return [...left, ...Array.from({ length: missing }, () => '0'), ...right]
}

/**
 * Masks an IPv6 address that `isIPv6` accepted.
 *
 * @param address - A valid IPv6 address, with or without a zone suffix.
 * @returns The first three groups, lower case and without leading zeros, followed by `:x`; an
 *   IPv4-mapped address is masked as IPv4.
 */
function maskIpv6(address: string): string {
  const zone = address.indexOf('%')
  const lower = (zone === -1 ? address : address.slice(0, zone)).toLowerCase()
  if (lower.startsWith(MAPPED_PREFIX) && isIPv4(lower.slice(MAPPED_PREFIX.length))) {
    return maskIpv4(lower.slice(MAPPED_PREFIX.length))
  }
  const kept = expandGroups(lower)
    .slice(0, KEPT_GROUPS)
    .map((group) => Number.parseInt(group, 16).toString(16))
  return `${kept.join(':')}:${MASK}`
}

/**
 * Masks a client address.
 *
 * @param raw - The address as the server reported it; any value at run time.
 * @returns `203.0.113.x` for `203.0.113.47`; `2001:db8:12:x` for `2001:db8:12:3400::5`;
 *   `203.0.113.x` for `::ffff:203.0.113.47`; `x` for anything else, a host name, an out-of-range
 *   octet, a CIDR suffix, an empty string and a value that is not a string included.
 */
export function maskClientAddress(raw: string): string {
  if (typeof raw !== 'string') {
    return MASK
  }
  if (isIPv4(raw)) {
    return maskIpv4(raw)
  }
  return isIPv6(raw) ? maskIpv6(raw) : MASK
}
