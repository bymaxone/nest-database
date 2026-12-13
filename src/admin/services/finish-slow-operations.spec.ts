/**
 * Unit tests for `finishSlowOperation`.
 *
 * Layer: unit.
 * Goal: the service-side text rules on one operation: the cap applied again, sensitive-pattern
 * withholding in any case, an adapter's withholding kept with its reason, every figure kept on a
 * withheld row, and the row built member by member without changing its input.
 * Mocks: none.
 */
import { BUILT_IN_SENSITIVE_PATTERNS } from '../bymax-database-admin.constants'
import { finishSlowOperation } from './finish-slow-operations'

import type { SlowOperation } from '@bymax-one/nest-database/shared'

/** The figures every row carries, which no rule may change. */
const FIGURES = {
  id: 'op-1',
  calls: 12,
  totalTimeMs: 340,
  meanTimeMs: 28.3,
  records: 7,
  target: 'accounts'
} as const

/** The rules of the default options plus one additional pattern. */
const RULES = { maxLength: 1000, patterns: [...BUILT_IN_SENSITIVE_PATTERNS, 'ssn'] }

/**
 * Builds an operation as an adapter returns it.
 *
 * @param overrides - The members that differ from a clean, untruncated row.
 * @returns The operation.
 */
function operation(overrides: Partial<SlowOperation> = {}): SlowOperation {
  return {
    ...FIGURES,
    text: 'select id from accounts where id = $1',
    isTextTruncated: false,
    textWithheldReason: null,
    ...overrides
  }
}

describe('finishSlowOperation: a clean text', () => {
  /** A text within the cap that matches nothing is returned as it came, with no reason. */
  it('keeps a clean text and every figure', () => {
    // Arrange
    const item = operation()

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished).toStrictEqual(item)
  })

  /** A text the adapter already cut keeps its `isTextTruncated` flag. */
  it('keeps the truncation flag the adapter set', () => {
    // Arrange
    const item = operation({ isTextTruncated: true })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.isTextTruncated).toBe(true)
    expect(finished.text).toBe(item.text)
  })

  /**
   * An adapter defect: a text longer than the cap.
   *
   * The service cuts it at the cap and flags the cut, so no adapter can exceed the bound.
   */
  it('cuts a text longer than the cap and flags it', () => {
    // Arrange
    const item = operation({ text: 'select '.concat('a'.repeat(50)) })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 20 })

    // Assert
    expect(finished.text).toBe(item.text?.slice(0, 20))
    expect(finished.isTextTruncated).toBe(true)
    expect(finished.textWithheldReason).toBeNull()
  })

  /** A pair that would be split by the service's cut is dropped whole. */
  it('never splits a surrogate pair when it cuts', () => {
    // Arrange
    const item = operation({ text: `${'a'.repeat(9)}\u{1f600}tail` })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 10 })

    // Assert
    expect(finished.text).toBe('a'.repeat(9))
    expect(finished.isTextTruncated).toBe(true)
  })

  /** A cap of `0` empties the text, which is then not withheld: it is cut. */
  it('turns an adapter text into an empty cut text with a cap of zero', () => {
    // Arrange
    const item = operation()

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 0 })

    // Assert
    expect(finished).toStrictEqual({
      ...item,
      text: '',
      isTextTruncated: true,
      textWithheldReason: null
    })
  })

  /** An empty text with a cap of `0` is not truncated. */
  it('does not flag an empty text with a cap of zero', () => {
    // Arrange
    const item = operation({ text: '' })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 0 })

    // Assert
    expect(finished).toStrictEqual(item)
  })
})

describe('finishSlowOperation: sensitive patterns', () => {
  /** The example of the specification: a column named `password_hash`. */
  it('withholds a text that names a password column', () => {
    // Arrange
    const item = operation({ text: 'UPDATE users SET password_hash = $1 WHERE id = $2' })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished).toStrictEqual({
      ...FIGURES,
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'sensitive_pattern'
    })
  })

  /** An additional pattern, in mixed case, withholds like a built-in one. */
  it('withholds a text that matches an additional pattern in mixed case', () => {
    // Arrange
    const item = operation({ text: 'select SsN from people' })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.text).toBeNull()
    expect(finished.textWithheldReason).toBe('sensitive_pattern')
  })

  /** A text the adapter had cut, then withheld by the service, is not marked as truncated. */
  it('clears the truncation flag of a withheld text', () => {
    // Arrange
    const item = operation({ text: 'select api key from t', isTextTruncated: true })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.isTextTruncated).toBe(false)
    expect(finished.textWithheldReason).toBe('sensitive_pattern')
  })

  /**
   * A pattern that lies only beyond the cap.
   *
   * The check runs on the capped text, which is what would leave the service, so the text is cut
   * and returned, not withheld.
   */
  it('does not withhold for a pattern that lies beyond the cap', () => {
    // Arrange
    const item = operation({ text: `select 1 ${'x'.repeat(30)} password` })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 20 })

    // Assert
    expect(finished.text).toHaveLength(20)
    expect(finished.isTextTruncated).toBe(true)
    expect(finished.textWithheldReason).toBeNull()
  })

  /** A pattern that straddles the cap is cut away and so is not found. */
  it('does not withhold for a pattern the cap cut in half', () => {
    // Arrange
    const item = operation({ text: 'select pass-word-secre' })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, maxLength: 20 })

    // Assert
    expect(finished.text).toBe('select pass-word-sec')
    expect(finished.textWithheldReason).toBeNull()
  })

  /** With no patterns nothing is withheld. */
  it('returns a text that names a password when the list is empty', () => {
    // Arrange
    const item = operation({ text: 'select password from t' })

    // Act
    const finished = finishSlowOperation(item, { ...RULES, patterns: [] })

    // Assert
    expect(finished.text).toBe('select password from t')
  })
})

describe('finishSlowOperation: a text the adapter withheld', () => {
  /** An adapter that could not prove the text constant-free stays withheld with its reason. */
  it('keeps a possible_literal row withheld', () => {
    // Arrange
    const item = operation({ text: null, textWithheldReason: 'possible_literal' })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished).toStrictEqual({
      ...FIGURES,
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'possible_literal'
    })
  })

  /** A server-withheld row keeps its reason. */
  it('keeps a server_withheld row withheld', () => {
    // Arrange
    const item = operation({ text: null, textWithheldReason: 'server_withheld' })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.text).toBeNull()
    expect(finished.textWithheldReason).toBe('server_withheld')
  })

  /** An adapter's own `sensitive_pattern` reason is kept. */
  it('keeps a reason the adapter gave even when it names the service rule', () => {
    // Arrange
    const item = operation({ text: null, textWithheldReason: 'sensitive_pattern' })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.textWithheldReason).toBe('sensitive_pattern')
  })

  /**
   * A defective adapter that left no reason.
   *
   * The row gets the closed-set value that claims least; the reason is never `null` for a withheld
   * text.
   */
  it('gives not_recorded to a withheld row that has no reason', () => {
    // Arrange
    const item = operation({ text: null, textWithheldReason: null })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.textWithheldReason).toBe('not_recorded')
  })

  /** A withheld row is never flagged as truncated, even when the adapter said so. */
  it('clears the truncation flag of an adapter-withheld row', () => {
    // Arrange
    const item = operation({
      text: null,
      isTextTruncated: true,
      textWithheldReason: 'not_recorded'
    })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.isTextTruncated).toBe(false)
  })
})

describe('finishSlowOperation: the row', () => {
  /** Every withheld row keeps all six figures, whoever withheld it. */
  it.each([
    ['the adapter', operation({ text: null, textWithheldReason: 'possible_literal' })],
    ['the service', operation({ text: 'select secret from t' })]
  ])('keeps every figure of a row withheld by %s', (_who, item) => {
    // Arrange / Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished).toMatchObject(FIGURES)
    expect(finished.text).toBeNull()
  })

  /** A record count and a target that the source does not report stay `null`. */
  it('keeps null figures as null', () => {
    // Arrange
    const item = operation({ records: null, target: null })

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished.records).toBeNull()
    expect(finished.target).toBeNull()
  })

  /** The input is not changed and the answer is a new frozen object. */
  it.each([
    ['a clean row', operation()],
    ['a sensitive row', operation({ text: 'select token from t' })],
    ['an adapter-withheld row', operation({ text: null, textWithheldReason: 'not_recorded' })]
  ])('returns a new frozen object and leaves %s as it was', (_label, item) => {
    // Arrange
    const before = structuredClone(item)

    // Act
    const finished = finishSlowOperation(item, RULES)

    // Assert
    expect(finished).not.toBe(item)
    expect(Object.isFrozen(finished)).toBe(true)
    expect(item).toStrictEqual(before)
  })

  /** A member an adapter added to the row never reaches the caller. */
  it.each([
    ['a clean row', operation()],
    ['a sensitive row', operation({ text: 'select token from t' })],
    ['an adapter-withheld row', operation({ text: null, textWithheldReason: 'not_recorded' })]
  ])('builds %s with only the declared members', (_label, item) => {
    // Arrange
    const smuggled = { ...item, host: 'db-host.internal.example' }

    // Act
    const finished = finishSlowOperation(smuggled, RULES)

    // Assert
    expect(Object.keys(finished).sort()).toStrictEqual(
      [
        'calls',
        'id',
        'isTextTruncated',
        'meanTimeMs',
        'records',
        'target',
        'text',
        'textWithheldReason',
        'totalTimeMs'
      ].sort()
    )
  })
})
