/**
 * Unit tests for `groupClientAddresses`.
 *
 * Layer: unit.
 * Goal: the fixed order of the procedure: the raw bound and `hasExactCounts`, masking before
 * grouping, the sort by count and then by address, and the group bound and `isTruncated`; the
 * input is never changed.
 * Mocks: none.
 */
import { groupClientAddresses } from './group-client-addresses'

import type { RawClientAddress } from './group-client-addresses'

/**
 * Builds `count` addresses of one /24 network each, with counts that fall from `count` to 1.
 *
 * @param count - How many addresses.
 * @returns Addresses `10.0.<n>.1`, the first with the most sessions.
 */
function networks(count: number): RawClientAddress[] {
  return Array.from({ length: count }, (_, index) => ({
    address: `10.0.${String(index)}.1`,
    count: count - index
  }))
}

describe('groupClientAddresses: masking before grouping', () => {
  /**
   * AC-45.
   *
   * `203.0.113.47` with 3 sessions and `203.0.113.48` with 2 are one group of 5.
   */
  it('adds the counts of addresses that mask to the same group', () => {
    // Arrange
    const raw = [
      { address: '203.0.113.47', count: 3 },
      { address: '203.0.113.48', count: 2 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 100 })

    // Assert
    expect(result).toStrictEqual({
      groups: [{ address: '203.0.113.x', count: 5 }],
      isTruncated: false,
      hasExactCounts: true
    })
  })

  /** An IPv4-mapped address and a plain IPv4 address of the same network are one group. */
  it('groups an IPv4-mapped address with its IPv4 network', () => {
    // Arrange
    const raw = [
      { address: '::ffff:203.0.113.47', count: 1 },
      { address: '203.0.113.9', count: 1 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 100 })

    // Assert
    expect(result.groups).toStrictEqual([{ address: '203.0.113.x', count: 2 }])
  })

  /** Unparseable addresses all fall into the group `x`, and no raw text is returned. */
  it('groups unparseable addresses under x', () => {
    // Arrange
    const raw = [
      { address: 'db.internal', count: 2 },
      { address: '', count: 1 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 100 })

    // Assert
    expect(result.groups).toStrictEqual([{ address: 'x', count: 3 }])
    expect(JSON.stringify(result)).not.toContain('db.internal')
  })
})

describe('groupClientAddresses: the address bound', () => {
  /** Fewer addresses than the bound: every address was read, the counts are exact. */
  it('is exact with fewer addresses than clientAddressLimit', () => {
    // Arrange / Act
    const result = groupClientAddresses(networks(2), { clientLimit: 10, clientAddressLimit: 3 })

    // Assert
    expect(result.hasExactCounts).toBe(true)
    expect(result.groups).toHaveLength(2)
  })

  /** Exactly the bound: still exact. */
  it('is exact with exactly clientAddressLimit addresses', () => {
    // Arrange / Act
    const result = groupClientAddresses(networks(3), { clientLimit: 10, clientAddressLimit: 3 })

    // Assert
    expect(result.hasExactCounts).toBe(true)
    expect(result.groups).toHaveLength(3)
  })

  /**
   * One more than the bound.
   *
   * The counts are floors, and the extra address is not counted.
   */
  it('is not exact with one more address, and the extra one is not counted', () => {
    // Arrange: the fourth address carries 1 session and is the extra one.
    const raw = networks(4)

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 3 })

    // Assert
    expect(result.hasExactCounts).toBe(false)
    expect(result.groups).toStrictEqual([
      { address: '10.0.0.x', count: 4 },
      { address: '10.0.1.x', count: 3 },
      { address: '10.0.2.x', count: 2 }
    ])
  })

  /** No addresses at all is exact and empty. */
  it('returns no groups for no addresses', () => {
    // Arrange / Act
    const result = groupClientAddresses([], { clientLimit: 10, clientAddressLimit: 3 })

    // Assert
    expect(result).toStrictEqual({ groups: [], isTruncated: false, hasExactCounts: true })
  })
})

describe('groupClientAddresses: the group bound', () => {
  /** Fewer groups than the bound: nothing is dropped. */
  it('is not truncated with fewer groups than clientLimit', () => {
    // Arrange / Act
    const result = groupClientAddresses(networks(2), { clientLimit: 3, clientAddressLimit: 10 })

    // Assert
    expect(result.isTruncated).toBe(false)
    expect(result.groups).toHaveLength(2)
  })

  /** Exactly the bound: nothing is dropped. */
  it('is not truncated with exactly clientLimit groups', () => {
    // Arrange / Act
    const result = groupClientAddresses(networks(3), { clientLimit: 3, clientAddressLimit: 10 })

    // Assert
    expect(result.isTruncated).toBe(false)
    expect(result.groups).toHaveLength(3)
  })

  /** More groups than the bound: the smallest are dropped and the list says so. */
  it('drops the smallest groups when there are more than clientLimit', () => {
    // Arrange / Act
    const result = groupClientAddresses(networks(5), { clientLimit: 3, clientAddressLimit: 10 })

    // Assert
    expect(result.isTruncated).toBe(true)
    expect(result.hasExactCounts).toBe(true)
    expect(result.groups.map((group) => group.count)).toStrictEqual([5, 4, 3])
  })
})

describe('groupClientAddresses: the order', () => {
  /** The largest count comes first, whatever the order the adapter gave. */
  it('sorts by count, largest first', () => {
    // Arrange
    const raw = [
      { address: '10.0.1.1', count: 1 },
      { address: '10.0.2.1', count: 9 },
      { address: '10.0.3.1', count: 4 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 10 })

    // Assert
    expect(result.groups.map((group) => group.count)).toStrictEqual([9, 4, 1])
  })

  /** Equal counts are ordered by masked address in code-unit order, the same everywhere. */
  it('orders equal counts by masked address', () => {
    // Arrange
    const raw = [
      { address: '10.0.9.1', count: 2 },
      { address: '10.0.10.1', count: 2 },
      { address: '10.0.1.1', count: 2 },
      { address: '2001:db8::1', count: 2 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 10, clientAddressLimit: 10 })

    // Assert
    expect(result.groups.map((group) => group.address)).toStrictEqual([
      '10.0.1.x',
      '10.0.10.x',
      '10.0.9.x',
      '2001:db8:0:x'
    ])
  })

  /** The dropped groups are the last ones in this order, so a tie at the cut keeps the first address. */
  it('drops the later address of a tie at the cut', () => {
    // Arrange
    const raw = [
      { address: '10.0.2.1', count: 1 },
      { address: '10.0.1.1', count: 1 }
    ]

    // Act
    const result = groupClientAddresses(raw, { clientLimit: 1, clientAddressLimit: 10 })

    // Assert
    expect(result.groups).toStrictEqual([{ address: '10.0.1.x', count: 1 }])
    expect(result.isTruncated).toBe(true)
  })
})

describe('groupClientAddresses: the input', () => {
  /** The raw array and its rows are not changed, whatever the bounds cut. */
  it('does not change or retain the input', () => {
    // Arrange
    const raw = networks(4).map((row) => Object.freeze(row))
    const frozen = Object.freeze([...raw])
    const before = JSON.stringify(frozen)

    // Act
    const result = groupClientAddresses(frozen, { clientLimit: 2, clientAddressLimit: 3 })

    // Assert
    expect(JSON.stringify(frozen)).toBe(before)
    expect(result.groups.every((group) => !raw.some((row) => row === (group as unknown)))).toBe(
      true
    )
  })
})
