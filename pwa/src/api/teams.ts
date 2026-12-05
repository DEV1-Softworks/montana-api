import { readCache, updateCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError, request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { CURRENT_USER_KEY, type CurrentUser } from './profile'

export const DROP_PLAYER_PATH = '/teams/members/drop'

export interface Team {
  id: number
  team_name: string
  team_logo: string | null
  /** "2023-08-19" or "2023-08-19 00:00:00", depending on the database. */
  foundation_date: string
  brochure: string | null
}

/** A player on a team. The API shares only their names with teammates. */
export interface TeamMember {
  id: number
  team_id: number
  user_id: number
  user: {
    id: number
    name: string
    /** From the player's profile; null until they create one. */
    first_name: string | null
    last_name: string | null
  }
}

/** The teams the signed-in user captains. */
export async function fetchMyTeams(token: string): Promise<Team[]> {
  const response = await request<{ data: Team[] }>('/teams', { token })

  return response.data
}

/** Where the teams the user plays on are saved on the device. */
export const PLAYER_TEAMS_KEY = 'player-teams'

/** The teams the signed-in user plays on, by name. */
export async function fetchPlayerTeams(token: string): Promise<Team[]> {
  const response = await request<{ data: Team[] }>('/user/teams', { token })

  return response.data
}

/** One team, or null when it doesn't exist (or was deleted). */
export async function fetchTeam(token: string, teamId: number): Promise<Team | null> {
  try {
    const response = await request<{ data: Team }>(`/teams/${teamId}`, { token })

    return response.data
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }

    throw error
  }
}

/**
 * The team's players. Only its captain and its own players may see them:
 * anyone else gets a 403 with the API's explanation.
 */
export async function fetchTeamMembers(token: string, teamId: number): Promise<TeamMember[]> {
  const response = await request<{ members: TeamMember[] }>(`/teams/${teamId}/members`, {
    token,
  })

  return response.members
}

/** "Ana López" from the profile, or the account name when there is no profile. */
export function playerName(member: TeamMember): string {
  const fullName = [member.user.first_name, member.user.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')

  return fullName || member.user.name
}

/** The saved roster of a team (see TeamView). */
export function rosterCacheKey(teamId: number): string {
  return `team-members:${teamId}`
}

/**
 * The change that drops a player from a team, for the outbox. Only the
 * captain may send it; the API refuses anyone else.
 */
export function dropPlayer(teamId: number, member: TeamMember, teamName?: string): NewChange {
  const player = playerName(member)

  return {
    method: 'POST',
    path: DROP_PLAYER_PATH,
    body: { team_id: teamId, user_id: member.user_id },
    label: teamName ? `Quitar a ${player} de ${teamName}` : `Quitar a ${player} del equipo`,
  }
}

/**
 * The change that takes the signed-in user off a team, for the outbox. It
 * is the same request as dropping a player, with their own id: the API
 * lets any player leave.
 */
export function leaveTeam(teamId: number, userId: number, teamName?: string): NewChange {
  return {
    method: 'POST',
    path: DROP_PLAYER_PATH,
    body: { team_id: teamId, user_id: userId },
    label: teamName ? `Salir de ${teamName}` : 'Salir del equipo',
  }
}

interface DropBody {
  team_id: number
  user_id: number
}

function dropBody(entry: OutboxEntry): DropBody | null {
  if (entry.path !== DROP_PLAYER_PATH || typeof entry.body !== 'object' || entry.body === null) {
    return null
  }

  const { team_id: teamId, user_id: userId } = entry.body as Partial<DropBody>

  return typeof teamId === 'number' && typeof userId === 'number'
    ? { team_id: teamId, user_id: userId }
    : null
}

/** The players these outbox changes drop from the team (by user id). */
export function droppedPlayers(entries: OutboxEntry[], teamId: number): Set<number> {
  const players = new Set<number>()

  for (const entry of entries) {
    const body = dropBody(entry)

    if (body?.team_id === teamId) {
      players.add(body.user_id)
    }
  }

  return players
}

/**
 * Once the API has dropped a player, take them off the saved roster too, so
 * the team shows without them even before its next refresh, or without
 * signal. When the player was the signed-in user (they left), the team also
 * leaves their saved list of teams. Other changes are left alone.
 */
export async function forgetDroppedPlayer(entry: OutboxEntry): Promise<void> {
  const body = dropBody(entry)

  if (!body) {
    return
  }

  await updateCache<TeamMember[]>(rosterCacheKey(body.team_id), (players) =>
    players.filter((player) => player.user_id !== body.user_id),
  )

  if ((await readCache<CurrentUser>(CURRENT_USER_KEY))?.data.id === body.user_id) {
    await updateCache<Team[]>(PLAYER_TEAMS_KEY, (teams) =>
      teams.filter((team) => team.id !== body.team_id),
    )
  }
}
