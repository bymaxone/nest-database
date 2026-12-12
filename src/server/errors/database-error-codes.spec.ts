/**
 * Unit tests for the message and status maps of the error catalog.
 *
 * Layer: unit.
 * Goal: every one of the thirteen codes has one fixed English sentence and the HTTP status of the
 * code table, and the codes re-exported here are the ones `./shared` defines.
 * Mocks: none.
 */
import { HttpStatus } from '@nestjs/common'

import { DATABASE_ERROR_CODES as SHARED_CODES } from '../../shared'
import {
  DATABASE_ERROR_CODES,
  DATABASE_ERROR_MESSAGES,
  DATABASE_ERROR_STATUS
} from './database-error-codes'

/** The code table of the specification: code, then HTTP status, in catalog order. */
const EXPECTED_STATUS: readonly (readonly [string, number])[] = [
  ['database.invalid_options', 500],
  ['database.adapter_incompatible', 500],
  ['database.driver_missing', 500],
  ['database.connection_not_found', 404],
  ['database.not_ready', 503],
  ['database.unavailable', 503],
  ['database.invalid_query', 400],
  ['database.limit_exceeded', 400],
  ['database.unknown_section', 404],
  ['database.read_timeout', 503],
  ['database.admin_busy', 503],
  ['database.admin_read_failed', 500],
  ['database.shutdown_timeout', 500]
]

describe('DATABASE_ERROR_CODES (core re-export)', () => {
  /**
   * Single definition.
   *
   * The catalog is defined once, in `./shared`; the core hands back the same object.
   */
  it('is the object `./shared` defines', () => {
    // Arrange / Act / Assert
    expect(DATABASE_ERROR_CODES).toBe(SHARED_CODES)
  })
})

describe('DATABASE_ERROR_MESSAGES', () => {
  /**
   * Coverage of the catalog.
   *
   * Exactly one message per code, in catalog order: a code added without a message is caught here.
   */
  it('has one message for each of the thirteen codes, in catalog order', () => {
    // Arrange
    const expected = Object.values(DATABASE_ERROR_CODES)

    // Act
    const actual = [...DATABASE_ERROR_MESSAGES.keys()]

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Fixed sentences.
   *
   * A message is a complete sentence with no placeholder: nothing is interpolated into it, so no
   * value of a caller or of a server can reach a client through it.
   */
  it('holds only non-empty sentences ending in a period, with no placeholder', () => {
    // Arrange
    const messages = [...DATABASE_ERROR_MESSAGES.values()]

    // Act
    const offenders = messages.filter(
      (message) => message.length === 0 || !message.endsWith('.') || /[{$%]/.test(message)
    )

    // Assert
    expect(messages).toHaveLength(13)
    expect(offenders).toEqual([])
  })

  /**
   * Distinct messages.
   *
   * Two codes sharing a sentence would make a response ambiguous to read.
   */
  it('gives every code a different message', () => {
    // Arrange
    const messages = [...DATABASE_ERROR_MESSAGES.values()]

    // Act
    const distinct = new Set(messages)

    // Assert
    expect(distinct.size).toBe(messages.length)
  })

  /**
   * Engine neutrality.
   *
   * No message names an engine (threats T3 and T12).
   */
  it('names no engine in any message', () => {
    // Arrange
    const messages = [...DATABASE_ERROR_MESSAGES.values()].join(' ').toLowerCase()

    // Act
    const hasEngineName = /postgres|mongo|mysql|\bpg\b/.test(messages)

    // Assert
    expect(hasEngineName).toBe(false)
  })
})

describe('DATABASE_ERROR_STATUS', () => {
  /**
   * HTTP column of the code table.
   *
   * Each code maps to the status the specification lists, in catalog order.
   */
  it('maps each code to the HTTP status of the code table', () => {
    // Arrange
    const expected = [...EXPECTED_STATUS]

    // Act
    const actual = [...DATABASE_ERROR_STATUS.entries()]

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Status type.
   *
   * The values are `HttpStatus` members, so a response status is never a magic number.
   */
  it('uses only the four HttpStatus values of the code table', () => {
    // Arrange
    const statuses = new Set(DATABASE_ERROR_STATUS.values())

    // Act / Assert
    expect(statuses).toEqual(
      new Set([
        HttpStatus.INTERNAL_SERVER_ERROR,
        HttpStatus.NOT_FOUND,
        HttpStatus.SERVICE_UNAVAILABLE,
        HttpStatus.BAD_REQUEST
      ])
    )
  })
})
