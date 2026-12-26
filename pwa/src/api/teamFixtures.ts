import { request } from '@/lib/http'
import { hasResult, isPostponed, winnerOf, type Fixture, type FixtureTeam } from './fixtures'
import { leagueDay } from './timezones'

/** A team's match, with the tournament it is played in. */
export interface TeamFixture extends Fixture {
  tournament: {
    id: number
    league_id: number
    tournament_name: string
    /** A code from sports. */
    sport: number
    /**
     * The time zone of its league: a value from timezones. It says which
     * day it is at the field. Missing from a copy saved before the API
     * sent it.
     */
    timezone?: string
  }
}

/**
 * The day it is at the field of a team's match, "2027-01-16": its league's
 * clock tells, not this phone's. A team can play in leagues of two time
 * zones, so each match has its own.
 */
export function dayAtField(fixture: TeamFixture, now: Date = new Date()): string {
  return leagueDay(fixture.tournament.timezone, now)
}

/** Where a team's matches are saved on the device. */
export function teamFixturesKey(teamId: number): string {
  return `team-fixtures:${teamId}`
}

/**
 * Every match of a team, in all its tournaments, in the order they are
 * played. Anyone signed in may see them.
 */
export async function fetchTeamFixtures(token: string, teamId: number): Promise<TeamFixture[]> {
  const response = await request<{ data: TeamFixture[] }>(`/teams/${teamId}/fixtures`, { token })

  return response.data
}

/** A team's matches as its players look for them. */
export interface TeamMatches {
  /** The one it plays next. */
  next: TeamFixture | undefined
  /** The ones after that, the soonest first. */
  upcoming: TeamFixture[]
  /** The ones waiting for a new day, by the day they had. */
  postponed: TeamFixture[]
  /** The ones it played, and those whose day passed without a result yet, the latest first. */
  past: TeamFixture[]
}

/** When a match is played, to put matches in order; one without a time comes last in its day. */
function moment(fixture: TeamFixture): string {
  return `${fixture.match_date} ${fixture.match_time ?? '~'}`
}

/**
 * Sorts a team's matches into the ones to come and the ones behind it,
 * each by when it is played. A match is still to come while it has no
 * result and its day hasn't passed at its field. A postponed one is
 * neither: nobody knows when it will be played, and the day it keeps says
 * nothing.
 */
export function teamMatches(fixtures: TeamFixture[], now: Date = new Date()): TeamMatches {
  // Compared as text, character by character: "~" then follows every digit.
  const inOrder = [...fixtures].sort((a, b) => {
    const [first, second] = [moment(a), moment(b)]

    return first === second ? a.id - b.id : first < second ? -1 : 1
  })
  const isWaiting = (fixture: TeamFixture) => !hasResult(fixture) && isPostponed(fixture)
  const isToCome = (fixture: TeamFixture) =>
    !hasResult(fixture) && !isPostponed(fixture) && fixture.match_date >= dayAtField(fixture, now)
  const [next, ...upcoming] = inOrder.filter(isToCome)

  return {
    next,
    upcoming,
    postponed: inOrder.filter(isWaiting),
    past: inOrder.filter((fixture) => !isToCome(fixture) && !isWaiting(fixture)).reverse(),
  }
}

/**
 * How a match went for a team: "Victoria", or null while it has no result.
 * In the second leg of a tie the penalties settle the tie, not the match:
 * "Derrota; ganó la serie en penales".
 */
export function outcome(fixture: Fixture, teamId: number): string | null {
  if (!hasResult(fixture)) {
    return null
  }

  const { home_penalties: home, away_penalties: away } = fixture
  const describe = (winner: FixtureTeam | undefined) =>
    !winner ? 'Empate' : winner.id === teamId ? 'Victoria' : 'Derrota'

  if (home === null || away === null) {
    return describe(winnerOf(fixture))
  }

  if (fixture.leg !== 2) {
    return `${describe(winnerOf(fixture))} en penales`
  }

  const match = describe(winnerOf({ ...fixture, home_penalties: null, away_penalties: null }))
  const through = home > away ? fixture.home_team : fixture.away_team

  return `${match}; ${through.id === teamId ? 'ganó' : 'perdió'} la serie en penales`
}
