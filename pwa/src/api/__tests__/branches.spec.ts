import { describe, expect, it } from 'vitest'
import { branchesOf, branchName, BRANCHES, FEMALE, MALE, MIXED } from '../branches'
import { AMERICAN_FOOTBALL, FLAG_FOOTBALL, SOCCER } from '../sports'

describe('branches', () => {
  // The API's App\\Enums\\Branch and the README have the same codes.
  it('keep their codes', () => {
    expect(BRANCHES).toEqual([
      { value: 1, label: 'Varonil' },
      { value: 2, label: 'Femenil' },
      { value: 3, label: 'Mixta' },
    ])
    expect([MALE, FEMALE, MIXED]).toEqual([1, 2, 3])
  })

  it('are the sport’s: only flag football is played mixed', () => {
    const codes = (sport: number | null | undefined) => branchesOf(sport).map(({ value }) => value)

    expect(codes(SOCCER)).toEqual([MALE, FEMALE])
    expect(codes(AMERICAN_FOOTBALL)).toEqual([MALE, FEMALE])
    expect(codes(FLAG_FOOTBALL)).toEqual([MALE, FEMALE, MIXED])
    expect(codes(null)).toEqual([MALE, FEMALE])
    expect(codes(undefined)).toEqual([MALE, FEMALE])
  })

  it('are named as a line of their own, and not at all when there is none', () => {
    expect(branchName(MALE)).toBe('Rama varonil')
    expect(branchName(FEMALE)).toBe('Rama femenil')
    expect(branchName(MIXED)).toBe('Rama mixta')
    expect(branchName(null)).toBeNull()
    expect(branchName(undefined)).toBeNull()
    expect(branchName(9)).toBeNull()
  })
})
