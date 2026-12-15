import { request } from '@/lib/http'

export interface League {
  id: number
  /** The only user who may change the league and its tournaments. */
  responsible_user_id: number
  league_name: string
  address: string
  latitude: string
  longitude: string
}

export interface Tournament {
  id: number
  league_id: number
  tournament_name: string
  description: string
  rules_url: string
}

export async function fetchLeagues(token: string): Promise<League[]> {
  const response = await request<{ data: League[] }>('/leagues', { token })

  return response.data
}

/** Where a league's tournaments are saved on the device (see LeagueView). */
export function leagueTournamentsKey(leagueId: number): string {
  return `league-tournaments:${leagueId}`
}

export async function fetchLeagueTournaments(
  token: string,
  leagueId: number,
): Promise<Tournament[]> {
  const response = await request<{ data: Tournament[] }>(`/leagues/${leagueId}/tournaments`, {
    token,
  })

  return response.data
}
