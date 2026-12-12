/**
 * Unit tests for the core's tokens and limits.
 *
 * Layer: unit.
 * Goal: the two tokens are symbols with the documented descriptions and the three limits hold the
 * values of the specification.
 * Mocks: none.
 */
import {
  BYMAX_DATABASE_EVENTS,
  BYMAX_DATABASE_OPTIONS,
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DEFAULT_DATABASE_CONNECTION,
  MAX_DATABASE_CONNECTIONS
} from './bymax-database.constants'

describe('injection tokens', () => {
  /**
   * Token kind.
   *
   * A token is a `Symbol`, so no string in an application can collide with it.
   */
  it.each([
    ['BYMAX_DATABASE_OPTIONS', BYMAX_DATABASE_OPTIONS],
    ['BYMAX_DATABASE_EVENTS', BYMAX_DATABASE_EVENTS]
  ])('%s is a symbol described by its own name', (name, token) => {
    // Arrange / Act / Assert
    expect(typeof token).toBe('symbol')
    expect(token.description).toBe(name)
  })

  /**
   * Distinct tokens.
   *
   * Two tokens that were the same symbol would resolve one provider for both.
   */
  it('keeps the two tokens apart', () => {
    // Arrange / Act / Assert
    expect(BYMAX_DATABASE_OPTIONS).not.toBe(BYMAX_DATABASE_EVENTS)
  })
})

describe('limits', () => {
  /**
   * Values of the specification.
   *
   * The default name, the connection cap and the contract version are part of the public contract.
   */
  it('holds the values of the specification', () => {
    // Arrange / Act / Assert
    expect(DEFAULT_DATABASE_CONNECTION).toBe('default')
    expect(MAX_DATABASE_CONNECTIONS).toBe(8)
    expect(DATABASE_ADAPTER_CONTRACT_VERSION).toBe(1)
  })
})
