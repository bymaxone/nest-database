/**
 * The cap on the length of an operation text.
 *
 * Layer: utility. A pure, linear function: no regular expression, no state, no I/O. The unit is the
 * UTF-16 code unit, the one `String.prototype.length` counts, so the cap agrees with the length an
 * adapter and a caller measure. A cut never separates the two halves of a surrogate pair: the
 * result is never an ill-formed string made by the cap.
 */

/** The first code unit of the range of high surrogates. */
const HIGH_SURROGATE_FIRST = 0xd800

/** The last code unit of the range of high surrogates. */
const HIGH_SURROGATE_LAST = 0xdbff

/** The first code unit of the range of low surrogates. */
const LOW_SURROGATE_FIRST = 0xdc00

/** The last code unit of the range of low surrogates. */
const LOW_SURROGATE_LAST = 0xdfff

/** A text after the cap, and whether the cap cut it. */
export interface CappedText {
  /** The text, at most the cap long. */
  readonly text: string
  /** `true` exactly when something was cut. */
  readonly isTruncated: boolean
}

/**
 * Tells whether a code unit is a high surrogate.
 *
 * @param unit - A UTF-16 code unit.
 * @returns `true` for 0xD800 to 0xDBFF.
 */
function isHighSurrogate(unit: number): boolean {
  return unit >= HIGH_SURROGATE_FIRST && unit <= HIGH_SURROGATE_LAST
}

/**
 * Tells whether a code unit is a low surrogate.
 *
 * @param unit - A UTF-16 code unit.
 * @returns `true` for 0xDC00 to 0xDFFF.
 */
function isLowSurrogate(unit: number): boolean {
  return unit >= LOW_SURROGATE_FIRST && unit <= LOW_SURROGATE_LAST
}

/**
 * Cuts a text to at most `maxLength` UTF-16 code units.
 *
 * The unit is the UTF-16 code unit, as `String.prototype.length` counts it. A surrogate pair is
 * never split: when the cut would fall between a high surrogate and its low surrogate, the text is
 * cut one unit earlier, so the result is then `maxLength - 1` long. A lone surrogate is not a pair
 * and is cut like any other unit. A cap of `0` leaves an empty text.
 *
 * @param text - The text.
 * @param maxLength - The cap, a non-negative integer.
 * @returns The text, unchanged when it is at most `maxLength` long, and whether it was cut.
 */
export function capText(text: string, maxLength: number): CappedText {
  if (text.length <= maxLength) {
    return { text, isTruncated: false }
  }
  // `charCodeAt(-1)` is `NaN`, which is neither surrogate, so a cap of `0` never splits a pair.
  const isPairSplit =
    isHighSurrogate(text.charCodeAt(maxLength - 1)) && isLowSurrogate(text.charCodeAt(maxLength))
  return { text: text.slice(0, isPairSplit ? maxLength - 1 : maxLength), isTruncated: true }
}
