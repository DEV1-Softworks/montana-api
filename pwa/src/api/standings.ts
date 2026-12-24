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
  /** What the team scored: goals or points, as its sport counts. */
  score_for: number
  /** What it let in. */
  score_against: number
  /** What it scored less what it let in. */
  score_difference: number
  points: number
  /**
   * The group this is the table of (see groups), each with positions of
   * its own. Null in a tournament of one group; missing in copies saved
   * before the API sent it, when all had one.
   */
  group_number?: number | null
}

/**
 * Where a tournament's standings are saved on the device. Not under
 * "tournament-standings", where copies from before the scores were renamed
 * may remain: they would show without them.
 */
export function standingsKey(tournamentId: number): string {
  return `tournament-table:${tournamentId}`
}

/** A tournament's table, first to last. Empty until it has fixtures. */
export async function fetchStandings(token: string, tournamentId: number): Promise<Standing[]> {
  const response = await request<{ data: Standing[] }>(`/tournaments/${tournamentId}/standings`, {
    token,
  })

  return response.data
}
