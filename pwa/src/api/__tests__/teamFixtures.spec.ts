import { describe, expect, it } from 'vitest'
import { ok, rexHalcones, teamRex, torneoApertura } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import type { OutboxEntry } from '@/lib/db'
import { ApiError } from '@/lib/http'
import {
  deleteFixtures,
  pendingFixtureChanges,
  recordResult,
  updateFixture,
  whenAndWhere,
  winnerOf,
} from '../fixtures'
import {
  dayAtField,
  fetchTeamFixtures,
  outcome,
  teamFixturesKey,
  teamMatches,
  type TeamFixture,
} from '../teamFixtures'
import { addTeamToTournament } from '../tournamentTeams'

const TODAY = '2027-01-20'
/** Midday on that day, in every time zone a league can be in. */
const NOW = new Date('2027-01-20T18:00:00Z')
const apertura = { id: 11, league_id: 3, tournament_name: 'Apertura 2027', sport: 1 }

/** A match of Team Rex (id 7) on a day, numbered by it. */
function match(day: string, result: Partial<TeamFixture> = {}): TeamFixture {
  return {
    ...rexHalcones,
    id: Number(day.replaceAll('-', '')),
    match_date: day,
    tournament: apertura,
    ...result,
  }
}

function days(fixtures: TeamFixture[]): string[] {
  return fixtures.map((fixture) => fixture.match_date)
}

describe('a team’s matches', () => {
  it('are asked for with the session token', async () => {
    const fetchMock = mockFetch(() => ok([match('2027-01-23')]))

    await expect(fetchTeamFixtures('1|abc', 7)).resolves.toEqual([match('2027-01-23')])
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/teams\/7\/fixtures$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('pass errors on', async () => {
    mockFetch(() => jsonResponse(404, { success: false, message: 'No se encontró el equipo.' }))

    await expect(fetchTeamFixtures('1|abc', 7)).rejects.toBeInstanceOf(ApiError)
  })

  it('are saved by team', () => {
    expect(teamFixturesKey(7)).toBe('team-fixtures:7')
  })
})

describe('dayAtField', () => {
  it('is the day on the clock of the match’s league', () => {
    const at = new Date('2027-01-21T05:30:00Z')
    const inLeague = (timezone?: string) =>
      match(TODAY, { tournament: { ...apertura, ...(timezone ? { timezone } : {}) } })

    expect(dayAtField(inLeague('America/Cancun'), at)).toBe('2027-01-21')
    expect(dayAtField(inLeague('America/Tijuana'), at)).toBe('2027-01-20')
    // Saved before the API told: in the centre's, like every league then.
    expect(dayAtField(inLeague(), at)).toBe('2027-01-20')
  })

  it('is today’s by default', () => {
    expect(dayAtField(match(TODAY))).toBe(dayAtField(match(TODAY), new Date()))
  })
})

describe('teamMatches', () => {
  it('puts the next one first, then the rest to come, then the ones behind, latest first', () => {
    const played = { home_score: 2, away_score: 1 }
    const matches = teamMatches(
      [
        match('2027-01-02', played),
        match('2027-01-09', played),
        match('2027-01-23'),
        match('2027-01-30'),
        match('2027-02-06'),
      ],
      NOW,
    )

    expect(matches.next?.match_date).toBe('2027-01-23')
    expect(days(matches.upcoming)).toEqual(['2027-01-30', '2027-02-06'])
    expect(days(matches.past)).toEqual(['2027-01-09', '2027-01-02'])
  })

  it('orders them by day and time itself, the ones without a time last in their day', () => {
    const matches = teamMatches(
      [
        match('2027-01-30'),
        { ...match('2027-01-23'), id: 3 },
        { ...match('2027-01-23', { match_time: '18:30' }), id: 2 },
        { ...match('2027-01-23', { match_time: '09:00' }), id: 4 },
        { ...match('2027-01-23'), id: 1 },
      ],
      NOW,
    )

    expect([matches.next, ...matches.upcoming].map((fixture) => fixture?.id)).toEqual([
      4, 2, 1, 3, 20270130,
    ])
  })

  it('counts today’s match as still to come', () => {
    expect(teamMatches([match(TODAY)], NOW).next?.match_date).toBe(TODAY)
  })

  it('leaves a match whose day passed behind, though it has no result yet', () => {
    const matches = teamMatches([match('2027-01-19'), match('2027-01-23')], NOW)

    expect(matches.next?.match_date).toBe('2027-01-23')
    expect(days(matches.past)).toEqual(['2027-01-19'])
  })

  it('leaves a match with a result behind, even one recorded ahead of its day', () => {
    const matches = teamMatches([match('2027-01-23', { home_score: 0, away_score: 0 })], NOW)

    expect(matches.next).toBeUndefined()
    expect(matches.upcoming).toEqual([])
    expect(days(matches.past)).toEqual(['2027-01-23'])
  })

  it('goes by the day at each match’s field, not by this phone’s', () => {
    const inLeague = (id: number, timezone: string) =>
      match(TODAY, { id, tournament: { ...apertura, timezone } })
    const fixtures = [
      inLeague(1, 'America/Cancun'),
      inLeague(2, 'America/Mexico_City'),
      inLeague(3, 'America/Tijuana'),
    ]
    const toCome = (at: string) => {
      const matches = teamMatches(fixtures, new Date(at))

      return [matches.next, ...matches.upcoming].flatMap((fixture) => fixture?.id ?? [])
    }

    // The 20th everywhere.
    expect(toCome('2027-01-21T04:59:00Z')).toEqual([1, 2, 3])
    // Midnight in Cancún: the 21st there, and nowhere else.
    expect(toCome('2027-01-21T05:00:00Z')).toEqual([2, 3])
    expect(toCome('2027-01-21T06:00:00Z')).toEqual([3])
    expect(toCome('2027-01-21T07:59:00Z')).toEqual([3])
    expect(toCome('2027-01-21T08:00:00Z')).toEqual([])
    expect(days(teamMatches(fixtures, new Date('2027-01-21T08:00:00Z')).past)).toHaveLength(3)
  })

  it('goes by the centre’s day for a match saved before the API told its time zone', () => {
    expect(teamMatches([match(TODAY)], new Date('2027-01-21T05:59:00Z')).next?.id).toBe(20270120)
    expect(teamMatches([match(TODAY)], new Date('2027-01-21T06:00:00Z')).next).toBeUndefined()
  })

  it('goes by now when no moment is given', () => {
    expect(teamMatches([match('2099-01-17')]).next?.match_date).toBe('2099-01-17')
    expect(days(teamMatches([match('2020-01-17')]).past)).toEqual(['2020-01-17'])
  })

  it('has nothing for a team without matches', () => {
    expect(teamMatches([])).toEqual({ next: undefined, upcoming: [], postponed: [], past: [] })
  })

  it('keeps postponed matches apart: nobody knows when they will be played', () => {
    const at = '2027-01-10T15:00:00.000000Z'
    const matches = teamMatches(
      [
        // Its day is the soonest, and the other's passed: neither says anything.
        match('2027-01-21', { id: 31, postponed_at: at }),
        match('2027-01-09', { id: 32, postponed_at: at }),
        match('2027-01-23', { id: 33 }),
        match('2027-01-30', { id: 34 }),
        match('2027-01-16', { id: 35, home_score: 1, away_score: 0 }),
      ],
      NOW,
    )

    expect(matches.next?.id).toBe(33)
    expect(matches.upcoming.map(({ id }) => id)).toEqual([34])
    expect(matches.postponed.map(({ id }) => id)).toEqual([32, 31])
    expect(matches.past.map(({ id }) => id)).toEqual([35])
  })

  it('leaves a match that was played behind, whatever else it says', () => {
    const played = match('2027-01-16', {
      home_score: 1,
      away_score: 0,
      postponed_at: '2027-01-10T15:00:00.000000Z',
    })

    expect(teamMatches([played], NOW)).toEqual({
      next: undefined,
      upcoming: [],
      postponed: [],
      past: [played],
    })
  })

  it('goes by the phone’s day when none is given', () => {
    expect(teamMatches([match('2000-01-01')]).past).toHaveLength(1)
    expect(teamMatches([match('2999-01-01')]).next).toBeDefined()
  })
})

describe('outcome', () => {
  // Team Rex (7) is at home against Halcones (8).
  it.each([
    [{ home_score: 2, away_score: 1 }, 'Victoria', 'Derrota'],
    [{ home_score: 0, away_score: 3 }, 'Derrota', 'Victoria'],
    [{ home_score: 1, away_score: 1 }, 'Empate', 'Empate'],
    [
      { home_score: 1, away_score: 1, home_penalties: 3, away_penalties: 4 },
      'Derrota en penales',
      'Victoria en penales',
    ],
    // A first leg can end in a draw, and a second is won or lost on its own score.
    [{ leg: 1, home_score: 1, away_score: 1 }, 'Empate', 'Empate'],
    [{ leg: 2, home_score: 1, away_score: 0 }, 'Victoria', 'Derrota'],
    // The penalties of a second leg settle the tie, not the match.
    [
      { leg: 2, home_score: 2, away_score: 1, home_penalties: 3, away_penalties: 5 },
      'Victoria; perdió la serie en penales',
      'Derrota; ganó la serie en penales',
    ],
    [
      { leg: 2, home_score: 1, away_score: 1, home_penalties: 4, away_penalties: 3 },
      'Empate; ganó la serie en penales',
      'Empate; perdió la serie en penales',
    ],
  ])('tells each team how %o went', (result, home, away) => {
    expect(outcome(match('2027-01-16', result), 7)).toBe(home)
    expect(outcome(match('2027-01-16', result), 8)).toBe(away)
  })

  it('is unknown until there is a result', () => {
    expect(outcome(match('2027-01-16'), 7)).toBeNull()
  })
})

describe('what the lists of matches share', () => {
  it('say when and where a match is played, as far as it is known', () => {
    expect(whenAndWhere(match('2027-01-16'))).toBe('sábado, 16 de enero')
    expect(whenAndWhere(match('2027-01-16', { match_time: '18:30', field_name: 'Cancha 2' }))).toBe(
      'sábado, 16 de enero · 18:30 · Cancha 2',
    )
    expect(whenAndWhere(match('2027-01-16', { postponed_at: '2027-01-10T15:00:00.000000Z' }))).toBe(
      'Por reprogramar',
    )
  })

  it('know who won, on penalties if it came to that', () => {
    expect(winnerOf(match('2027-01-16', { home_score: 2, away_score: 1 }))?.id).toBe(7)
    expect(
      winnerOf(
        match('2027-01-16', {
          home_score: 1,
          away_score: 1,
          home_penalties: 3,
          away_penalties: 4,
        }),
      )?.id,
    ).toBe(8)
    expect(winnerOf(match('2027-01-16', { home_score: 1, away_score: 1 }))).toBeUndefined()
  })

  it('count the changes to any tournament’s matches that wait to be sent', () => {
    const waiting = [
      recordResult(rexHalcones, { home_score: 2, away_score: 1 }, 1),
      updateFixture(rexHalcones, { match_date: '2027-01-17', match_time: null, field_name: null }),
      deleteFixtures({ ...torneoApertura, id: 12 }),
      // Not about matches.
      addTeamToTournament(torneoApertura, teamRex),
    ].map((change, id) => ({ ...change, id }) as unknown as OutboxEntry)

    expect(pendingFixtureChanges(waiting)).toBe(3)
    expect(pendingFixtureChanges([])).toBe(0)
  })
})
