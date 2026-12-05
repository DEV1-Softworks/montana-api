import { ApiError, request } from '@/lib/http'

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
