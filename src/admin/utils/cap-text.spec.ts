/**
 * Unit tests for `capText`.
 *
 * Layer: unit.
 * Goal: the cap is counted in UTF-16 code units, leaves a text at the cap whole, cuts a longer one
 * at the cap, never separates a surrogate pair, and with a cap of `0` leaves nothing.
 * Mocks: none.
 */
import { capText } from './cap-text'

/** A character outside the basic plane: two code units, `😀`. */
const PAIR = '\u{1f600}'

/** The cap of the default options. */
const CAP = 1000

describe('capText: lengths around the cap', () => {
  /**
   * The table of lengths.
   *
   * A text of at most the cap is returned as given and is not truncated; one unit more is cut at
   * the cap and is truncated.
   */
  it.each([
    ['an empty text', 0, 10, 0, false],
    ['one unit under the cap', 9, 10, 9, false],
    ['exactly the cap', 10, 10, 10, false],
    ['one unit over the cap', 11, 10, 10, true],
    ['far over the cap', 10_001, 10_000, 10_000, true]
  ])('%s', (_label, length, cap, expectedLength, isTruncated) => {
    // Arrange
    const text = 'a'.repeat(length)

    // Act
    const capped = capText(text, cap)

    // Assert
    expect(capped.text).toHaveLength(expectedLength)
    expect(capped.text).toBe(text.slice(0, expectedLength))
    expect(capped.isTruncated).toBe(isTruncated)
  })

  /** A text at the cap is the same string, not a copy that could differ. */
  it('returns the input string itself when it fits', () => {
    // Arrange
    const text = 'x'.repeat(CAP)

    // Act
    const capped = capText(text, CAP)

    // Assert
    expect(capped).toStrictEqual({ text, isTruncated: false })
  })
})

describe('capText: surrogate pairs', () => {
  /**
   * A pair that straddles the cap.
   *
   * The high surrogate is the last unit that fits and the low surrogate the first that does not:
   * the cut is made one unit earlier, so the result is `cap - 1` long and ends before the pair.
   */
  it('cuts one unit earlier when the cut would separate a pair', () => {
    // Arrange
    const text = `${'a'.repeat(9)}${PAIR}bcd`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text: 'a'.repeat(9), isTruncated: true })
  })

  /** A pair that ends exactly at the cap is kept whole. */
  it('keeps a pair that ends exactly at the cap', () => {
    // Arrange
    const text = `${'a'.repeat(8)}${PAIR}bcd`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text: `${'a'.repeat(8)}${PAIR}`, isTruncated: true })
  })

  /** A pair that starts at the cap is dropped whole, the cut falling before it. */
  it('drops a pair that starts at the cap', () => {
    // Arrange
    const text = `${'a'.repeat(10)}${PAIR}`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text: 'a'.repeat(10), isTruncated: true })
  })

  /** A pair that fits whole is not truncated. */
  it('does not truncate a text that is one pair and fits', () => {
    // Arrange / Act
    const capped = capText(PAIR, 2)

    // Assert
    expect(capped).toStrictEqual({ text: PAIR, isTruncated: false })
  })

  /** A lone high surrogate at the very end fits and is returned unchanged. */
  it('returns a text that ends in a lone high surrogate unchanged', () => {
    // Arrange
    const text = `${'a'.repeat(9)}\ud83d`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text, isTruncated: false })
  })

  /** A lone high surrogate followed by an ordinary unit is not a pair and is cut like any unit. */
  it('cuts after a high surrogate that is not followed by a low one', () => {
    // Arrange
    const text = `${'a'.repeat(9)}\ud83dz`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text: `${'a'.repeat(9)}\ud83d`, isTruncated: true })
  })

  /** An ordinary unit followed by a low surrogate is not a pair either. */
  it('cuts before a low surrogate that does not follow a high one', () => {
    // Arrange
    const text = `${'a'.repeat(10)}\ude00`

    // Act
    const capped = capText(text, 10)

    // Assert
    expect(capped).toStrictEqual({ text: 'a'.repeat(10), isTruncated: true })
  })

  /**
   * The edges of both surrogate ranges.
   *
   * Only a unit from 0xD800 to 0xDBFF followed by one from 0xDC00 to 0xDFFF is a pair; the units
   * just outside either range are ordinary and the cut is made at the cap.
   */
  it.each([
    ['first high and first low', '\ud800', '\udc00', true],
    ['last high and last low', '\udbff', '\udfff', true],
    ['unit below the high range', '퟿', '\udc00', false],
    ['unit above the high range', '\udc00', '\udc00', false],
    ['unit below the low range', '\ud800', '\udbff', false],
    ['unit above the low range', '\ud800', '', false]
  ])('%s', (_label, first, second, isPair) => {
    // Arrange
    const text = `ab${first}${second}cd`

    // Act
    const capped = capText(text, 3)

    // Assert
    expect(capped.text).toBe(isPair ? 'ab' : `ab${first}`)
    expect(capped.isTruncated).toBe(true)
  })
})

describe('capText: a cap of zero', () => {
  /** A non-empty text becomes empty and is marked as cut. */
  it('empties a non-empty text and marks it truncated', () => {
    // Arrange / Act
    const capped = capText('select 1', 0)

    // Assert
    expect(capped).toStrictEqual({ text: '', isTruncated: true })
  })

  /** An empty text stays empty and nothing was cut. */
  it('leaves an empty text empty and not truncated', () => {
    // Arrange / Act
    const capped = capText('', 0)

    // Assert
    expect(capped).toStrictEqual({ text: '', isTruncated: false })
  })

  /** A text that starts with a pair is emptied whole. */
  it('empties a text that starts with a pair', () => {
    // Arrange / Act
    const capped = capText(`${PAIR}x`, 0)

    // Assert
    expect(capped).toStrictEqual({ text: '', isTruncated: true })
  })
})
