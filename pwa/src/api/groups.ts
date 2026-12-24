import type { CodeOption } from './profileCodes'

/**
 * A tournament's groups. With one, every team plays every other; with
 * more, each team plays the others of its group, each group has its table,
 * and the playoffs take from all of them. The API decides all of it: this
 * is how the app words and lays it out.
 */

/** The most groups a tournament can have, as the API allows: A to H. */
export const MAX_GROUPS = 8

/** How many groups a tournament can be played in, to choose from. */
export const GROUP_COUNTS: readonly CodeOption[] = Array.from(
  { length: MAX_GROUPS },
  (_, index) => ({
    value: index + 1,
    label: index === 0 ? 'Un solo grupo' : `${index + 1} grupos`,
  }),
)

/** What a group is called, by its number: "Grupo A" for the first. */
export function groupName(number: number): string {
  return `Grupo ${String.fromCharCode(64 + number)}`
}

/**
 * How many groups a tournament has. One, for a copy saved before the API
 * told: all had one then.
 */
export function groupCount(tournament: { group_count?: number } | null | undefined): number {
  return tournament?.group_count ?? 1
}

/**
 * The group a number kept for a team stands for, or null when it is none
 * of the ones its tournament has: no team has a group in a tournament of
 * one, and a number left from when it had more means nothing.
 */
export function groupOf(number: number | null | undefined, count: number): number | null {
  return count > 1 && typeof number === 'number' && number >= 1 && number <= count ? number : null
}

/**
 * A match's or a table row's group, as it is shown: "Grupo A", or null
 * when it is of none, as in a tournament of one group and in the playoffs.
 */
export function groupLabel(each: { group_number?: number | null }): string | null {
  return typeof each.group_number === 'number' ? groupName(each.group_number) : null
}

export interface Group<T> {
  number: number
  /** "Grupo A". */
  name: string
  teams: T[]
}

/**
 * A tournament's teams laid out in its groups, in the order they came,
 * and the ones that have no group yet.
 */
export function teamsByGroup<T extends { group_number?: number | null }>(
  teams: T[],
  count: number,
): { groups: Group<T>[]; unplaced: T[] } {
  const groups = Array.from({ length: count > 1 ? count : 0 }, (_, index) => ({
    number: index + 1,
    name: groupName(index + 1),
    teams: [] as T[],
  }))
  const unplaced: T[] = []

  for (const team of teams) {
    const group = groupOf(team.group_number, count)

    if (group === null) {
      unplaced.push(team)
    } else {
      groups[group - 1]!.teams.push(team)
    }
  }

  return { groups, unplaced }
}

/**
 * Why a tournament's matches can't be made from its groups, as the API
 * would answer, or null when they can. The teams without a group are drawn
 * into the ones with the fewest when the matches are made, so they count:
 * what stops it is too few teams, or a group nobody can be drawn into
 * still short of two.
 */
export function groupsProblem(
  teams: { group_number?: number | null }[],
  count: number,
): string | null {
  if (count <= 1) {
    return teams.length < 2 ? 'Antes agrega al menos dos equipos al torneo.' : null
  }

  if (teams.length < 2 * count) {
    return `Antes agrega al menos ${2 * count} equipos al torneo: dos por cada uno de sus ${count} grupos.`
  }

  const { groups, unplaced } = teamsByGroup(teams, count)
  const sizes = groups.map((group) => group.teams.length)

  for (let drawn = 0; drawn < unplaced.length; drawn++) {
    sizes[sizes.indexOf(Math.min(...sizes))]! += 1
  }

  const short = sizes.findIndex((size) => size < 2)

  return short === -1
    ? null
    : `Cada grupo necesita al menos dos equipos. Antes mueve un equipo al ${groupName(short + 1)}.`
}
