import { request } from '@/lib/http'

export interface Team {
  id: number
  team_name: string
  team_logo: string | null
  /** "2023-08-19" or "2023-08-19 00:00:00", depending on the database. */
  foundation_date: string
  brochure: string | null
}

/** The teams the signed-in user captains. */
export async function fetchMyTeams(token: string): Promise<Team[]> {
  const response = await request<{ data: Team[] }>('/teams', { token })

  return response.data
}
