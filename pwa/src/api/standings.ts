import { request } from '@/lib/http'
import type { FixtureTeam } from './fixtures'

/**
 * A team's place in a tournament's table. The API works it out: it holds
 * the rules for points and ties.
 */
export interface Standing {
  /** Shared by teams that nothing tells apart. */
  position: number
  team: FixtureTeam
  played: number
  won: number
  drawn: number
  lost: number
  goals_for: number
  goals_against: number
  goal_difference: number
  points: number
}

/** Where a tournament's standings are saved on the device. */
export function standingsKey(tournamentId: number): string {
  return `tournament-standings:${tournamentId}`
}

/** A tournament's table, first to last. Empty until it has fixtures. */
export async function fetchStandings(token: string, tournamentId: number): Promise<Standing[]> {
  const response = await request<{ data: Standing[] }>(`/tournaments/${tournamentId}/standings`, {
    token,
  })

  return response.data
}
