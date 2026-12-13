/**
 * The grouping of raw client addresses into masked groups.
 *
 * Layer: utility. The procedure is fixed: bound the raw addresses, mask each one, add the counts of
 * equal masked addresses, sort, then bound the groups. Masking precedes grouping, so two sessions
 * from `203.0.113.47` and `203.0.113.48` are one entry of 2. The raw rows exist only inside the
 * call: they are never mutated, kept, logged or returned.
 */
import { maskClientAddress } from './mask-client-address'

import type { SessionClientGroups } from '@bymax-one/nest-database/shared'

/** One distinct raw client address and the sessions it holds. */
export interface RawClientAddress {
  /** The address as the server reported it. */
  readonly address: string
  /** The sessions that come from it. */
  readonly count: number
}

/** The two bounds of the procedure. */
export interface ClientGroupLimits {
  /** The most masked groups returned. */
  readonly clientLimit: number
  /** The most distinct raw addresses taken into account. */
  readonly clientAddressLimit: number
}

/**
 * Groups raw client addresses by their masked form.
 *
 * @param raw - At most `clientAddressLimit + 1` distinct raw addresses, the ones with the most
 *   sessions first; the extra one tells that the set was cut.
 * @param limits - `clientAddressLimit` and `clientLimit`.
 * @returns The groups, largest count first and then by masked address; `hasExactCounts` is `false`
 *   when `raw` held more than `clientAddressLimit` addresses, in which case the last one is not
 *   counted; `isTruncated` is `true` when more than `clientLimit` groups existed and the smallest
 *   were left out.
 */
export function groupClientAddresses(
  raw: readonly RawClientAddress[],
  limits: ClientGroupLimits
): SessionClientGroups {
  const hasExactCounts = raw.length <= limits.clientAddressLimit
  const counts = new Map<string, number>()
  for (const { address, count } of raw.slice(0, limits.clientAddressLimit)) {
    const masked = maskClientAddress(address)
    counts.set(masked, (counts.get(masked) ?? 0) + count)
  }
  // Code-unit order, the same on every platform: `localeCompare` would depend on the locale.
  const sorted = [...counts]
    .map(([address, count]) => ({ address, count }))
    // Stryker disable EqualityOperator: the addresses are the keys of a map, so two of them are never equal and `<` and `<=` order every pair alike.
    .sort((a, b) => b.count - a.count || (a.address < b.address ? -1 : 1))
  // Stryker restore EqualityOperator
  return {
    groups: sorted.slice(0, limits.clientLimit),
    isTruncated: sorted.length > limits.clientLimit,
    hasExactCounts
  }
}
