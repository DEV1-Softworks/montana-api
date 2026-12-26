import { request } from '@/lib/http'
import type { Fixture } from './fixtures'
import type { Tournament } from './leagues'
import type { Standing } from './standings'
import type { ListedSuspension } from './suspensions'

/**
 * A tournament as anyone with its public link sees it, account or not: what
 * it is, its matches, its table and, in the sports with cards, who misses
 * their team's next match, unless its league keeps that to itself. Nothing
 * else of its players, and of those only what they are called.
 */
export interface PublicTournament {
  tournament: Pick<
    Tournament,
    | 'tournament_name'
    | 'description'
    | 'rules_url'
    | 'start_date'
    | 'format'
    | 'branch'
    | 'group_count'
    | 'yellow_card_limit'
    | 'public_suspensions'
  > & {
    /** A code from sports. */
    sport: number
    league_name: string
    /**
     * The time zone of its league: a value from timezones. Missing from a
     * copy saved before the API sent it.
     */
    timezone?: string
  }
  fixtures: Fixture[]
  /** Empty until the tournament has fixtures. */
  standings: Standing[]
  /**
   * By team and then by name; always empty in the sports without cards,
   * and when the tournament doesn't name them (its public_suspensions).
   * Missing in a copy saved before the API told them.
   */
  suspended?: ListedSuspension[]
}

/** Where a shared tournament is saved on the device, to show it without signal. */
export function publicTournamentKey(token: string): string {
  return `public-tournament:${token}`
}

/** Needs no session: the token is all that opens it. */
export async function fetchPublicTournament(token: string): Promise<PublicTournament> {
  const response = await request<{ data: PublicTournament }>(`/public/tournaments/${token}`)

  return response.data
}
