import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { request } from '@/lib/http'
import type { FixtureTeam } from './fixtures'
import type { CodeOption } from './profileCodes'
import type { PlayerNames, PublicUser } from './profile'
import { sportRules } from './sports'

/**
 * The players who have to miss their team's next match because of their
 * cards. Only in the sports that have cards: nothing here applies to the
 * others. The API works them out, from the cards someone noted (see
 * App\Support\Suspensions): a player sent off misses a match, and so does
 * one who reaches the tournament's limit of yellow cards.
 */

/** The yellow cards that suspend a player in a new tournament, as in the API. */
export const DEFAULT_YELLOW_CARD_LIMIT = 5

/** In the form, the choice of no limit: yellow cards never add up to a suspension. */
export const NO_YELLOW_CARD_LIMIT = 0

/** The limits a tournament can have, as the API takes them: 2 to 10, or none. */
export const YELLOW_CARD_LIMITS: readonly CodeOption[] = [
  ...Array.from({ length: 9 }, (_, index) => ({
    value: index + 2,
    label: `${index + 2} amarillas`,
  })),
  { value: NO_YELLOW_CARD_LIMIT, label: 'Nunca: las amarillas no suspenden' },
]

/** Why a player misses a match, as the API names it. */
const REASONS = new Map([
  ['sent_off', 'expulsión'],
  ['yellow_cards', 'acumulación de amarillas'],
])

export interface Suspension {
  player: PublicUser
  /** How many matches they still have to miss. */
  matches: number
  /** Why, as the API names it: `sent_off`, `yellow_cards` or both. */
  reasons: string[]
}

/** A player who misses their team's next match in a tournament. */
export interface SuspendedPlayer extends Suspension {
  team: FixtureTeam
}

/**
 * What a list of suspended players shows of each: the signed-in lists
 * know who the player is, a tournament's public page only their name.
 */
export interface ListedSuspension {
  player: PlayerNames
  team: FixtureTeam
  matches: number
  reasons: string[]
}

/** A player of a team who misses its next match in one of its tournaments. */
export interface TeamSuspension extends Suspension {
  tournament: { id: number; league_id: number; tournament_name: string }
}

/** "1 partido · expulsión", or "2 partidos · expulsión y acumulación de amarillas". */
export function suspensionInWords(suspension: Pick<Suspension, 'matches' | 'reasons'>): string {
  const matches = suspension.matches === 1 ? '1 partido' : `${suspension.matches} partidos`
  // A reason this version doesn't know is left out.
  const reasons = suspension.reasons.flatMap((reason) => REASONS.get(reason) ?? [])

  return [matches, reasons.join(' y ')].filter(Boolean).join(' · ')
}

/**
 * What suspends a player in a tournament, in a sentence. Null in a sport
 * without cards, and for a tournament saved before the API told its limit.
 */
export function suspensionRule(tournament: {
  sport?: number
  yellow_card_limit?: number | null
}): string | null {
  const limit = tournament.yellow_card_limit

  if (!sportRules(tournament.sport).hasCards || limit === undefined) {
    return null
  }

  return limit === null
    ? 'Suspensiones: un partido por expulsión. Las amarillas no se acumulan.'
    : `Suspensiones: un partido por expulsión, y uno cada ${limit} amarillas acumuladas.`
}

/** Where a team's suspended players are saved on the device. */
export function teamSuspensionsKey(teamId: number): string {
  return `team-suspensions:${teamId}`
}

/**
 * A team's suspended players in every tournament where it has a match
 * left to play. Anyone signed in may see them.
 */
export async function fetchTeamSuspensions(
  token: string,
  teamId: number,
): Promise<TeamSuspension[]> {
  const response = await request<{ data: TeamSuspension[] }>(`/teams/${teamId}/suspensions`, {
    token,
  })

  return response.data
}

/**
 * How many changes that can suspend a player, or end a suspension, are
 * waiting to be sent: the cards noted in a match, and the results, which
 * say which matches were missed. Only the API works the suspensions out,
 * so they don't count them until then. Of one tournament, or of them all.
 */
export function pendingSuspensionChanges(entries: OutboxEntry[], tournamentId?: number): number {
  const path = new RegExp(`^/tournaments/${tournamentId ?? '\\d+'}/fixtures/\\d+/(stats|result)$`)

  return entries.filter((entry) => path.test(entry.path)).length
}

/**
 * A suspension the signed-in user is told of when they open the app: the
 * matches they have to miss with one of the teams they play on, or the
 * ones a player of a team they captain does, in one of its tournaments.
 */
export interface MySuspension {
  tournament: { id: number; league_id: number; tournament_name: string }
  team: FixtureTeam
  /** Who is suspended. Missing in a copy saved when it was always the user. */
  player?: PublicUser
  /** False for a player of a team the user captains. Missing as `player` is. */
  own?: boolean
  /** How many matches they still have to miss. */
  matches: number
  /** Why, as the API names it: `sent_off`, `yellow_cards` or both. */
  reasons: string[]
  /** The match where they earned the latest of them. */
  fixture_id: number
}

/** Where the user's own suspensions are saved on the device. */
export const MY_SUSPENSIONS_KEY = 'my-suspensions'

/**
 * The matches the signed-in user has to miss as a player, and the ones the
 * players of the teams they captain do: by tournament, then by team and by
 * name. Always none in the sports without cards.
 */
export async function fetchMySuspensions(token: string): Promise<MySuspension[]> {
  const response = await request<{ data: MySuspension[] }>('/user/suspensions', { token })

  return response.data
}

/**
 * Where the suspensions the user has seen are kept. On the device only: it
 * goes with the rest of the account's data when someone else signs in.
 */
export const SEEN_SUSPENSIONS_KEY = 'seen-suspensions'

/** Whether it is the user's own, and not one of a player they captain. */
export function isOwnSuspension(suspension: Pick<MySuspension, 'own'>): boolean {
  return suspension.own !== false
}

/**
 * One suspension: being suspended again later, for the cards of another
 * match, is news again. Missing the first match of two is not. A captain
 * is told of each of their players apart.
 */
export function suspensionKey(
  suspension: Pick<MySuspension, 'tournament' | 'team' | 'fixture_id' | 'player' | 'own'>,
): string {
  const key = `${suspension.tournament.id}:${suspension.team.id}:${suspension.fixture_id}`

  return isOwnSuspension(suspension) ? key : `${key}:${suspension.player?.id}`
}

/** What the user has to be told: the suspensions they haven't seen. */
export function suspensionNotices(suspensions: MySuspension[], seen: string[]): MySuspension[] {
  return suspensions.filter((suspension) => !seen.includes(suspensionKey(suspension)))
}

/**
 * "Te pierdes el próximo partido del equipo en el torneo.", or for a
 * captain "Se pierde el próximo partido de Team Rex en el torneo.".
 */
export function matchesToMissInWords(
  suspension: Pick<MySuspension, 'matches' | 'own' | 'team'>,
): string {
  const [who, team] = isOwnSuspension(suspension)
    ? ['Te pierdes', 'del equipo']
    : ['Se pierde', `de ${suspension.team.team_name}`]

  return suspension.matches === 1
    ? `${who} el próximo partido ${team} en el torneo.`
    : `${who} los próximos ${suspension.matches} partidos ${team} en el torneo.`
}

export async function readSeenSuspensions(): Promise<string[]> {
  return (await readCache<string[]>(SEEN_SUSPENSIONS_KEY))?.data ?? []
}

/**
 * Remembers that the user saw a suspension, and returns all they have
 * seen. The ones no longer listed are forgotten: they are over.
 */
export async function markSuspensionSeen(key: string, listed: MySuspension[]): Promise<string[]> {
  const current = new Set(listed.map(suspensionKey))
  const seen = [...new Set([...(await readSeenSuspensions()), key])].filter((each) =>
    current.has(each),
  )

  await writeCache(SEEN_SUSPENSIONS_KEY, seen)

  return seen
}
