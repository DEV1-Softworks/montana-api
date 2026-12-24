import { describe, expect, it } from 'vitest'
import {
  GROUP_COUNTS,
  groupCount,
  groupLabel,
  groupName,
  groupOf,
  groupsProblem,
  MAX_GROUPS,
  teamsByGroup,
} from '../groups'

const inGroup = (...numbers: (number | null)[]) =>
  numbers.map((number, index) => ({ id: index + 1, group_number: number }))

describe('groups', () => {
  it('can be one, the usual, or up to eight', () => {
    expect(MAX_GROUPS).toBe(8)
    expect(GROUP_COUNTS.map(({ value }) => value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(GROUP_COUNTS[0]!.label).toBe('Un solo grupo')
    expect(GROUP_COUNTS[1]!.label).toBe('2 grupos')
    expect(GROUP_COUNTS[7]!.label).toBe('8 grupos')
  })

  it('are named by a letter', () => {
    expect(groupName(1)).toBe('Grupo A')
    expect(groupName(2)).toBe('Grupo B')
    expect(groupName(8)).toBe('Grupo H')
  })

  it('are one for a tournament saved before the API told how many', () => {
    expect(groupCount({ group_count: 4 })).toBe(4)
    expect(groupCount({})).toBe(1)
    expect(groupCount(null)).toBe(1)
    expect(groupCount(undefined)).toBe(1)
  })

  it('only count a team’s group when its tournament has it', () => {
    expect(groupOf(2, 2)).toBe(2)
    expect(groupOf(1, 2)).toBe(1)
    expect(groupOf(3, 2)).toBeNull()
    expect(groupOf(0, 2)).toBeNull()
    expect(groupOf(null, 2)).toBeNull()
    expect(groupOf(undefined, 2)).toBeNull()
    // No team has a group in a tournament of one.
    expect(groupOf(1, 1)).toBeNull()
  })

  it('label a match or a table row, and not the ones of no group', () => {
    expect(groupLabel({ group_number: 2 })).toBe('Grupo B')
    expect(groupLabel({ group_number: null })).toBeNull()
    expect(groupLabel({})).toBeNull()
  })
})

describe('a tournament’s teams by group', () => {
  it('lays them out in the order they came, with the ones without a group apart', () => {
    const [one, two, three, four, five] = inGroup(2, 1, null, 2, 7)

    expect(teamsByGroup([one!, two!, three!, four!, five!], 3)).toEqual({
      groups: [
        { number: 1, name: 'Grupo A', teams: [two] },
        { number: 2, name: 'Grupo B', teams: [one, four] },
        { number: 3, name: 'Grupo C', teams: [] },
      ],
      // A group the tournament no longer has is no group.
      unplaced: [three, five],
    })
  })

  it('has no groups in a tournament of one', () => {
    const teams = inGroup(1, null)

    expect(teamsByGroup(teams, 1)).toEqual({ groups: [], unplaced: teams })
  })
})

describe('what stops the matches from being made', () => {
  it('is having fewer than two teams, in a tournament of one group', () => {
    const problem = 'Antes agrega al menos dos equipos al torneo.'

    expect(groupsProblem([], 1)).toBe(problem)
    expect(groupsProblem(inGroup(null), 1)).toBe(problem)
    expect(groupsProblem(inGroup(null, null), 1)).toBeNull()
    // Groups left from when it had more don't matter.
    expect(groupsProblem(inGroup(1, 2, 2), 1)).toBeNull()
  })

  it('is having fewer than two teams for each group', () => {
    expect(groupsProblem(inGroup(1, 1, 2), 2)).toBe(
      'Antes agrega al menos 4 equipos al torneo: dos por cada uno de sus 2 grupos.',
    )
    expect(groupsProblem(inGroup(null, null, null, null, null), 3)).toBe(
      'Antes agrega al menos 6 equipos al torneo: dos por cada uno de sus 3 grupos.',
    )
  })

  it('is a group that stays short once the teams without one are drawn', () => {
    expect(groupsProblem(inGroup(1, 1, 1, 2), 2)).toBe(
      'Cada grupo necesita al menos dos equipos. Antes mueve un equipo al Grupo B.',
    )
    expect(groupsProblem(inGroup(1, 1, 1, 1, 2, 2), 3)).toBe(
      'Cada grupo necesita al menos dos equipos. Antes mueve un equipo al Grupo C.',
    )
    // The one without a group is drawn into the shortest, which fills it.
    expect(groupsProblem(inGroup(1, 1, 1, 2, null), 2)).toBeNull()
    expect(groupsProblem(inGroup(1, 1, 2, 2), 2)).toBeNull()
    expect(groupsProblem(inGroup(null, null, null, null), 2)).toBeNull()
    expect(groupsProblem(inGroup(1, 1, 1, 1, null, null, null, null), 3)).toBeNull()
  })
})
