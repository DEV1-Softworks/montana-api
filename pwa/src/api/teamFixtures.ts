import { calendarDate } from '@/lib/format'
import { request } from '@/lib/http'
import { hasResult, winnerOf, type Fixture } from './fixtures'

/** A team's match, with the tournament it is played in. */
export interface TeamFixture extends Fixture {
  tournament: {
    id: number
    league_id: number
    tournament_name: string
    /** A code from sports. */
    sport: number
  }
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
 * result and its day hasn't passed.
 */
export function teamMatches(fixtures: TeamFixture[], today = calendarDate()): TeamMatches {
  // Compared as text, character by character: "~" then follows every digit.
  const inOrder = [...fixtures].sort((a, b) => {
    const [first, second] = [moment(a), moment(b)]

    return first === second ? a.id - b.id : first < second ? -1 : 1
  })
  const isToCome = (fixture: TeamFixture) => !hasResult(fixture) && fixture.match_date >= today
  const [next, ...upcoming] = inOrder.filter(isToCome)

  return { next, upcoming, past: inOrder.filter((fixture) => !isToCome(fixture)).reverse() }
}

/** How a match went for a team: "Victoria", or null while it has no result. */
export function outcome(fixture: Fixture, teamId: number): string | null {
  if (!hasResult(fixture)) {
    return null
  }

  const winner = winnerOf(fixture)

  if (!winner) {
    return 'Empate'
  }

  const result = winner.id === teamId ? 'Victoria' : 'Derrota'

  return fixture.home_penalties === null ? result : `${result} en penales`
}
