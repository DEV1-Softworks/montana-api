import { updateCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { request } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { isRecord } from '@/lib/records'
import { fixtureName, fixturesKey, type Fixture, type FixtureTeam } from './fixtures'
import type { PublicUser } from './profile'
import { sportRules, type SportRules } from './sports'
import type { SuspendedPlayer } from './suspensions'

/**
 * Who scored in a match and who was shown a card. Noting it is optional:
 * a match has its result without it. Only the responsible user of the
 * tournament's league notes it; anyone signed in sees it.
 */

/** What was noted of a player in a match. */
export interface PlayerNotes {
  /** Goals or points, as the tournament's sport counts. */
  scores: number
  /** Two of them send the player off. */
  yellow_cards: number
  /** Shown on its own, not after a second yellow one. */
  red_card: boolean
}

export interface StatsPlayer extends PublicUser, PlayerNotes {
  /**
   * Whether they had to miss this match for their cards (see suspensions).
   * Missing from copies saved before the API told.
   */
  suspended?: boolean
}

export interface StatsTeam extends FixtureTeam {
  /** In alphabetical order. */
  players: StatsPlayer[]
}

/**
 * A match's two teams, the home one first, with their players. The
 * league's responsible user gets every player, to pick from; anyone else,
 * only the ones with something to their name.
 */
export interface MatchStats {
  fixture_id: number
  teams: StatsTeam[]
}

/** What a player did, as it is sent. */
export interface PlayerLine extends PlayerNotes {
  team_id: number
  user_id: number
}

export interface Scorer {
  /** Shared by players who scored as many. */
  position: number
  player: PublicUser
  team: FixtureTeam
  scores: number
}

export interface CardedPlayer {
  player: PublicUser
  team: FixtureTeam
  yellow_cards: number
  red_cards: number
}

/** A tournament's players over all its matches: who scored, and who was shown a card. */
export interface TournamentStats {
  scorers: Scorer[]
  cards: CardedPlayer[]
  /**
   * The ones who miss their team's next match for their cards. Always
   * empty in a sport without cards. Missing from copies saved before the
   * API told.
   */
  suspended?: SuspendedPlayer[]
}

/** Where what was noted of a match's players is saved on the device. */
export function matchStatsKey(fixtureId: number): string {
  return `fixture-stats:${fixtureId}`
}

/** Where a tournament's scorers and cards are saved on the device. */
export function tournamentStatsKey(tournamentId: number): string {
  return `tournament-stats:${tournamentId}`
}

function statsPath(tournamentId: number, fixtureId: number): string {
  return `/tournaments/${tournamentId}/fixtures/${fixtureId}/stats`
}

export async function fetchMatchStats(
  token: string,
  tournamentId: number,
  fixtureId: number,
): Promise<MatchStats> {
  const response = await request<{ data: MatchStats }>(statsPath(tournamentId, fixtureId), {
    token,
  })

  return response.data
}

export async function fetchTournamentStats(
  token: string,
  tournamentId: number,
): Promise<TournamentStats> {
  const response = await request<{ data: TournamentStats }>(`/tournaments/${tournamentId}/stats`, {
    token,
  })

  return response.data
}

/** Whether there is anything to tell of a player. */
export function hasNotes(player: PlayerNotes): boolean {
  return player.scores > 0 || player.yellow_cards > 0 || player.red_card
}

/** What a player did, in words: "2 goles · amarilla". Empty when there is nothing to tell. */
export function notesInWords(player: PlayerNotes, rules: SportRules): string {
  const { scores, yellow_cards: yellow } = player

  return [
    scores > 0 && `${scores} ${scores === 1 ? rules.scoreSingular : rules.scoreName}`,
    yellow === 1 && 'amarilla',
    yellow > 1 && 'dos amarillas',
    player.red_card && 'roja',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The change that replaces what was noted of a match's players, for the
 * outbox. Players with nothing to their name are left out; with none left,
 * it takes it all back.
 */
export function saveMatchStats(
  fixture: Fixture,
  lines: PlayerLine[],
  sport: number | undefined,
): NewChange {
  return {
    method: 'PUT',
    path: statsPath(fixture.tournament_id, fixture.id),
    // Plain copies: IndexedDB can't store a reactive proxy.
    body: {
      players: lines.filter(hasNotes).map((line) => ({
        team_id: line.team_id,
        user_id: line.user_id,
        scores: line.scores,
        yellow_cards: line.yellow_cards,
        red_card: line.red_card,
      })),
    },
    label: `Guardar ${sportRules(sport).matchStatsName.toLowerCase()} de ${fixtureName(fixture)}`,
  }
}

function isLine(value: unknown): value is PlayerLine {
  return (
    isRecord(value) &&
    typeof value.team_id === 'number' &&
    typeof value.user_id === 'number' &&
    typeof value.scores === 'number' &&
    typeof value.yellow_cards === 'number' &&
    typeof value.red_card === 'boolean'
  )
}

type StatsChange =
  /** What was noted of a match's players is replaced. */
  | { kind: 'save'; tournamentId: number; fixtureId: number; lines: PlayerLine[] }
  /** A match lost its result, or a team turned out not to have shown up: nothing is left to tell. */
  | { kind: 'clear'; tournamentId: number; fixtureId: number }

/** What an outbox change does to what was noted of a match's players, if anything. */
function statsChange(entry: OutboxEntry): StatsChange | null {
  const path = /^\/tournaments\/(\d+)\/fixtures\/(\d+)\/(stats|result)$/.exec(entry.path)

  if (!path) {
    return null
  }

  const [tournamentId, fixtureId] = [Number(path[1]), Number(path[2])]
  const { body } = entry

  if (path[3] === 'result') {
    const isOver =
      entry.method === 'DELETE' || (isRecord(body) && typeof body.no_show_team_id === 'number')

    return isOver ? { kind: 'clear', tournamentId, fixtureId } : null
  }

  return entry.method === 'PUT' && isRecord(body) && Array.isArray(body.players)
    ? { kind: 'save', tournamentId, fixtureId, lines: body.players.filter(isLine) }
    : null
}

const NOTHING: PlayerNotes = { scores: 0, yellow_cards: 0, red_card: false }

/** A match's players with these lines in place of what was noted of them. */
function withLines(stats: MatchStats, lines: PlayerLine[]): MatchStats {
  return {
    ...stats,
    teams: stats.teams.map((team) => ({
      ...team,
      players: team.players.map((player) => {
        const line = lines.find(
          (candidate) => candidate.team_id === team.id && candidate.user_id === player.id,
        )

        return {
          ...player,
          ...(line
            ? { scores: line.scores, yellow_cards: line.yellow_cards, red_card: line.red_card }
            : NOTHING),
        }
      }),
    })),
  }
}

export interface ListedMatchStats {
  stats: MatchStats
  /** Changed on this device; the API doesn't have it yet. */
  pending: boolean
}

/**
 * What was noted of a match's players as it will be once the changes
 * waiting in the outbox are sent, applied in the order they were made.
 */
export function matchStatsWithPendingChanges(
  saved: MatchStats,
  entries: OutboxEntry[],
  fixtureId: number,
): ListedMatchStats {
  let stats = saved
  let pending = false

  for (const entry of entries) {
    const change = statsChange(entry)

    if (change?.fixtureId === fixtureId) {
      stats = withLines(stats, change.kind === 'save' ? change.lines : [])
      pending = true
    }
  }

  return { stats, pending }
}

/**
 * How many changes to what a tournament's players did are waiting to be
 * sent. Only the API works its lists out, so they don't count them until
 * then.
 */
export function pendingStats(entries: OutboxEntry[], tournamentId: number): number {
  return entries.filter((entry) => statsChange(entry)?.tournamentId === tournamentId).length
}

function isMatchStats(value: unknown): value is MatchStats {
  return (
    isRecord(value) &&
    typeof value.fixture_id === 'number' &&
    Array.isArray(value.teams) &&
    value.teams.every((team) => isRecord(team) && Array.isArray(team.players))
  )
}

/**
 * Make what is saved of a match's players match a change the API accepted
 * (see updateSavedData), so it keeps showing after the change leaves the
 * outbox, even without signal. The schedule's mark of the matches with
 * something noted follows. Other changes are left alone.
 */
export async function updateSavedStats(entry: OutboxEntry, response: unknown): Promise<void> {
  const change = statsChange(entry)

  if (!change) {
    return
  }

  const key = matchStatsKey(change.fixtureId)
  const answered = isRecord(response) && isMatchStats(response.data) ? response.data : undefined

  if (change.kind === 'save' && answered) {
    await writeCache(key, answered)
  } else {
    const lines = change.kind === 'save' ? change.lines : []
    await updateCache<MatchStats>(key, (stats) => withLines(stats, lines))
  }

  const noted =
    change.kind === 'save' &&
    (answered
      ? answered.teams.some((team) => team.players.some(hasNotes))
      : change.lines.some(hasNotes))

  await updateCache<Fixture[]>(fixturesKey(change.tournamentId), (fixtures) =>
    fixtures.map((fixture) =>
      fixture.id === change.fixtureId && Boolean(fixture.has_stats) !== noted
        ? { ...fixture, has_stats: noted }
        : fixture,
    ),
  )
}
