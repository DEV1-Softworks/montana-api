import { updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError, READ_TIMEOUT_MS, request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { groupName, groupOf } from './groups'
import { SOCCER } from './sports'
import type { ListedTeam, Team } from './teams'

/** Where the teams in a tournament are saved on the device. */
export function tournamentTeamsKey(tournamentId: number): string {
  return `tournament-teams:${tournamentId}`
}

/** The teams in a tournament, by name, each with its group. Anyone signed in may see them. */
export async function fetchTournamentTeams(token: string, tournamentId: number): Promise<Team[]> {
  const response = await request<{ data: Team[] }>(`/tournaments/${tournamentId}/teams`, { token })

  return response.data
}

/**
 * The teams captained by whoever has this exact email, or null when nobody
 * has it. Like lookUpUser, a POST that only reads: it needs a connection
 * and is never queued.
 */
export async function lookUpTeams(token: string, email: string): Promise<Team[] | null> {
  try {
    const response = await request<{ data: Team[] }>('/teams/lookup', {
      method: 'POST',
      body: { email },
      token,
      timeoutMs: READ_TIMEOUT_MS,
    })

    return response.data
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }

    throw error
  }
}

interface NamedTournament {
  id: number
  tournament_name: string
}

/**
 * The change that puts a team in a tournament, for the outbox. The team
 * stays with the change on the device, so the tournament can show it before
 * it is sent. Only the league's responsible user may send it.
 */
export function addTeamToTournament(tournament: NamedTournament, team: Team): NewChange {
  return {
    method: 'POST',
    path: `/tournaments/${tournament.id}/teams`,
    body: { team_id: team.id },
    // A plain copy: IndexedDB can't store a reactive proxy.
    details: {
      team: {
        id: team.id,
        team_name: team.team_name,
        sport: team.sport ?? SOCCER,
        branch: team.branch ?? null,
        // It gets in without a group.
        group_number: null,
        team_logo: team.team_logo,
        foundation_date: team.foundation_date,
        brochure: team.brochure,
      },
    },
    label: `Agregar a ${team.team_name} al torneo ${tournament.tournament_name}`,
  }
}

/**
 * The change that takes a team out of a tournament, for the outbox. Only
 * the league's responsible user may send it.
 */
export function removeTeamFromTournament(
  tournament: NamedTournament,
  team: Pick<Team, 'id' | 'team_name'>,
): NewChange {
  return {
    method: 'DELETE',
    path: `/tournaments/${tournament.id}/teams/${team.id}`,
    label: `Quitar a ${team.team_name} del torneo ${tournament.tournament_name}`,
  }
}

/**
 * Draws every team of a tournament into a group, straight at the API:
 * only it draws. Returns the teams, each with its new group. Every call
 * is a new draw. Only the league's responsible user may ask for it.
 */
export async function drawGroups(token: string, tournamentId: number): Promise<Team[]> {
  const response = await request<{ data: Team[] }>(`/tournaments/${tournamentId}/groups`, {
    method: 'PUT',
    token,
  })

  return response.data
}

/** Make a tournament's saved teams the ones the API answered a draw with, so the screen shows it. */
export async function rememberDraw(tournamentId: number, teams: Team[]): Promise<void> {
  await updateCache<Team[]>(tournamentTeamsKey(tournamentId), () => teams)
}

/**
 * The change that puts a team in a group of its tournament, for the
 * outbox. Only the league's responsible user may send it, and only while
 * the tournament has no matches.
 */
export function moveTeamToGroup(
  tournament: NamedTournament,
  team: Pick<Team, 'id' | 'team_name'>,
  group: number,
): NewChange {
  return {
    method: 'PUT',
    path: `/tournaments/${tournament.id}/teams/${team.id}/group`,
    body: { group_number: group },
    label: `Pasar a ${team.team_name} al ${groupName(group)} del torneo ${tournament.tournament_name}`,
  }
}

type EntryChange =
  | { kind: 'add'; tournamentId: number; team: Team }
  | { kind: 'remove'; tournamentId: number; teamId: number }
  | { kind: 'move'; tournamentId: number; teamId: number; group: number }

function isTeam(value: unknown): value is Team {
  return isRecord(value) && typeof value.id === 'number' && typeof value.team_name === 'string'
}

/** What an outbox change does to the teams in a tournament, if it is about them. */
function entryChange(entry: OutboxEntry): EntryChange | null {
  const moved = /^\/tournaments\/(\d+)\/teams\/(\d+)\/group$/.exec(entry.path)

  if (moved) {
    const group = isRecord(entry.body) ? entry.body.group_number : undefined

    return entry.method === 'PUT' && typeof group === 'number'
      ? { kind: 'move', tournamentId: Number(moved[1]), teamId: Number(moved[2]), group }
      : null
  }

  const path = /^\/tournaments\/(\d+)\/teams(?:\/(\d+))?$/.exec(entry.path)

  if (!path) {
    return null
  }

  const tournamentId = Number(path[1])

  if (entry.method === 'DELETE' && path[2] !== undefined) {
    return { kind: 'remove', tournamentId, teamId: Number(path[2]) }
  }

  const team = isRecord(entry.details) ? entry.details.team : undefined

  return entry.method === 'POST' && isTeam(team) ? { kind: 'add', tournamentId, team } : null
}

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

function byName<T extends Team>(teams: T[]): T[] {
  return [...teams].sort((a, b) => collator.compare(a.team_name, b.team_name))
}

/**
 * A tournament's teams, by name, as they will be once the changes waiting
 * in the outbox are sent, applied in the order they were made: added teams
 * join and moved ones show in their new group (both marked pending), and
 * removed ones leave. So a change shows at once, signal or not.
 */
export function tournamentTeamsWithPendingChanges(
  saved: Team[],
  entries: OutboxEntry[],
  tournamentId: number,
): ListedTeam[] {
  const listed = new Map<number, ListedTeam>(
    saved.map((team) => [team.id, { ...team, pending: false }]),
  )

  for (const entry of entries) {
    const change = entryChange(entry)

    if (change?.tournamentId !== tournamentId) {
      continue
    }

    if (change.kind === 'remove') {
      listed.delete(change.teamId)
    } else if (change.kind === 'move') {
      const team = listed.get(change.teamId)

      if (team) {
        listed.set(team.id, { ...team, group_number: change.group, pending: true })
      }
    } else if (!listed.has(change.team.id)) {
      listed.set(change.team.id, { ...change.team, pending: true })
    }
  }

  return byName([...listed.values()])
}

/**
 * The group of each team in a schedule the API just made, by the team's
 * id, or null when the answer has none: the teams that had no group were
 * drawn into one as it was made, and its matches say which.
 */
function groupsDrawnWith(entry: OutboxEntry, response: unknown): Map<number, number> | null {
  const fixtures = isRecord(response) ? response.data : undefined

  if (entry.method !== 'POST' || !Array.isArray(fixtures)) {
    return null
  }

  const groups = new Map<number, number>()

  for (const fixture of fixtures) {
    if (isRecord(fixture) && typeof fixture.group_number === 'number') {
      for (const team of [fixture.home_team, fixture.away_team]) {
        if (isRecord(team) && typeof team.id === 'number') {
          groups.set(team.id, fixture.group_number)
        }
      }
    }
  }

  return groups.size > 0 ? groups : null
}

/**
 * What a change the API accepted to a tournament itself does to the groups
 * of its saved teams, or null when it isn't one that does: a schedule made
 * says where the teams without a group were drawn, and a tournament left
 * with fewer groups takes the teams out of the ones that went.
 */
function groupsAfter(entry: OutboxEntry, response: unknown): [number, (team: Team) => Team] | null {
  const schedule = /^\/tournaments\/(\d+)\/fixtures$/.exec(entry.path)
  const drawn = schedule ? groupsDrawnWith(entry, response) : null

  if (schedule && drawn) {
    return [
      Number(schedule[1]),
      (team) => (drawn.has(team.id) ? { ...team, group_number: drawn.get(team.id) } : team),
    ]
  }

  const tournament = /^\/tournaments\/(\d+)$/.exec(entry.path)
  const count = isRecord(entry.body) ? entry.body.group_count : undefined

  return tournament && entry.method === 'PUT' && typeof count === 'number'
    ? [
        Number(tournament[1]),
        (team) => ({ ...team, group_number: groupOf(team.group_number, count) }),
      ]
    : null
}

/**
 * Make a tournament's saved teams match a change the API accepted (see
 * updateSavedData), so it keeps showing after the change leaves the outbox,
 * even without signal. Other changes are left alone.
 */
export async function updateSavedTournamentTeams(
  entry: OutboxEntry,
  response?: unknown,
): Promise<void> {
  const groups = groupsAfter(entry, response)

  if (groups) {
    await updateCache<Team[]>(tournamentTeamsKey(groups[0]), (teams) => teams.map(groups[1]))

    return
  }

  const change = entryChange(entry)

  if (!change) {
    return
  }

  await updateCache<Team[]>(tournamentTeamsKey(change.tournamentId), (teams) => {
    if (change.kind === 'remove') {
      return teams.filter((team) => team.id !== change.teamId)
    }

    if (change.kind === 'move') {
      return teams.map((team) =>
        team.id === change.teamId ? { ...team, group_number: change.group } : team,
      )
    }

    return teams.some((team) => team.id === change.team.id)
      ? teams
      : byName([...teams, change.team])
  })
}
