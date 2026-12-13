/**
 * Unit tests for the builders of the registry entries.
 *
 * Layer: unit.
 * Goal: a case and a group are frozen, so a consumer cannot rename a case or replace its `run`.
 * Mocks: none.
 */
import { defineCase, defineGroup } from './define'

describe('defineCase', () => {
  /**
   * Shape and freeze.
   *
   * The case carries exactly its id, title and run, and cannot be changed.
   */
  it('builds a frozen case with its id, title and run', async () => {
    // Arrange
    const run = jest.fn(() => Promise.resolve())

    // Act
    const conformanceCase = defineCase('group.name', 'A title', run)
    await conformanceCase.run({} as never)

    // Assert
    expect(Object.keys(conformanceCase).sort()).toEqual(['id', 'run', 'title'])
    expect(conformanceCase).toMatchObject({ id: 'group.name', title: 'A title' })
    expect(run).toHaveBeenCalledTimes(1)
    expect(Object.isFrozen(conformanceCase)).toBe(true)
  })
})

describe('defineGroup', () => {
  /**
   * Order and freeze.
   *
   * The group keeps the order given, is a copy and is frozen.
   */
  it('freezes a copy of the cases in the order given', () => {
    // Arrange
    const first = defineCase('a.one', 'One', () => Promise.resolve())
    const second = defineCase('a.two', 'Two', () => Promise.resolve())
    const cases = [first, second]

    // Act
    const group = defineGroup(cases)
    cases.pop()

    // Assert
    expect(group).toEqual([first, second])
    expect(Object.isFrozen(group)).toBe(true)
  })
})
