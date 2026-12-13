/**
 * Unit tests for `maskClientAddress`.
 *
 * Layer: unit.
 * Goal: every form of the masking rule: IPv4 keeps three octets, IPv6 keeps its first three groups
 * in a normal form, an IPv4-mapped address is masked as IPv4, and anything else, whatever its
 * length or type, becomes `x` with nothing of the input in the answer.
 * Mocks: none.
 */
import { maskClientAddress } from './mask-client-address'

describe('maskClientAddress: IPv4', () => {
  /** The last octet is replaced and the other three are kept as written. */
  it.each([
    ['203.0.113.47', '203.0.113.x'],
    ['0.0.0.0', '0.0.0.x'],
    ['255.255.255.255', '255.255.255.x'],
    ['10.20.30.40', '10.20.30.x']
  ])('masks %s as %s', (raw, masked) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw)).toBe(masked)
  })
})

describe('maskClientAddress: IPv6', () => {
  /**
   * Full and compressed forms.
   *
   * The first three groups are kept, lower case and without leading zeros, wherever the `::` falls.
   */
  it.each([
    ['2001:db8:12:3400::5', '2001:db8:12:x'],
    ['2001:db8::1', '2001:db8:0:x'],
    ['2001:DB8:0012::1', '2001:db8:12:x'],
    ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8:0:x'],
    ['1:2:3:4:5:6:7:8', '1:2:3:x'],
    ['::', '0:0:0:x'],
    ['::1', '0:0:0:x'],
    ['1::', '1:0:0:x'],
    ['1:2:3::', '1:2:3:x'],
    ['1:2::3:4:5', '1:2:0:x'],
    ['1::2:3:4:5:6:7', '1:0:2:x'],
    ['fdff:ffff:ffff::1', 'fdff:ffff:ffff:x']
  ])('masks %s as %s', (raw, masked) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw)).toBe(masked)
  })

  /** A zone suffix is dropped before the address is read and is never part of the answer. */
  it.each([
    ['fe80::1%eth0', 'fe80:0:0:x'],
    ['FE80:0:0:1::5%en0', 'fe80:0:0:x']
  ])('drops the zone of %s', (raw, masked) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw)).toBe(masked)
  })

  /** An embedded dotted quad stands for its two groups, which are never among the first three. */
  it.each([
    ['1:2:3:4:5:6:1.2.3.4', '1:2:3:x'],
    ['::1.2.3.4', '0:0:0:x'],
    ['64:ff9b::192.0.2.1', '64:ff9b:0:x'],
    ['::2:3:4:5:6:1.2.3.4', '0:2:3:x'],
    ['1::3:4:5:6:1.2.3.4', '1:0:3:x'],
    ['1:2:3:4:5:6:7:8', '1:2:3:x']
  ])('masks %s as %s', (raw, masked) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw)).toBe(masked)
  })

  /**
   * IPv4-mapped.
   *
   * `::ffff:a.b.c.d`, in any letter case and with a zone, is masked as IPv4. The hexadecimal form
   * of the same address is an ordinary IPv6 address and keeps its first three groups.
   */
  it.each([
    ['::ffff:203.0.113.47', '203.0.113.x'],
    ['::FFFF:203.0.113.47', '203.0.113.x'],
    ['::Ffff:10.1.2.3', '10.1.2.x'],
    ['::ffff:203.0.113.47%eth0', '203.0.113.x'],
    ['::ffff:7f00:1', '0:0:0:x']
  ])('masks %s as %s', (raw, masked) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw)).toBe(masked)
  })
})

describe('maskClientAddress: anything else', () => {
  /** An unrecognised value becomes `x` and none of it is returned. */
  it.each([
    [''],
    ['localhost'],
    ['db.internal'],
    ['999.1.1.1'],
    ['203.0.113.47/32'],
    ['2001:db8::/48'],
    ['1.2.3'],
    ['1.2.3.4.5'],
    [' 203.0.113.47'],
    ['203.0.113.47 '],
    ['203.0.113.47\n'],
    ['fe80::1%'],
    ['1:2:3:4:5:6:7:8:9'],
    [':::'],
    ['gggg::1'],
    ['unknown'],
    ['x']
  ])('masks %j as x', (raw) => {
    // Arrange / Act
    const masked = maskClientAddress(raw)

    // Assert
    expect(masked).toBe('x')
  })

  /** A value of the wrong type at run time is `x`. */
  it.each([[null], [undefined], [5], [{}], [['203.0.113.47']]])('masks %j as x', (raw) => {
    // Arrange / Act / Assert
    expect(maskClientAddress(raw as unknown as string)).toBe('x')
  })

  /** A very long garbage string is answered at once with `x`. */
  it('masks a 10000-character garbage string as x', () => {
    // Arrange
    const garbage = 'a:'.repeat(5000)

    // Act
    const masked = maskClientAddress(garbage)

    // Assert
    expect(masked).toBe('x')
  })

  /** A long run of one repeated character cannot make the parser backtrack. */
  it('masks a 10000-character run of colons as x', () => {
    // Arrange / Act / Assert
    expect(maskClientAddress(':'.repeat(10000))).toBe('x')
  })
})
