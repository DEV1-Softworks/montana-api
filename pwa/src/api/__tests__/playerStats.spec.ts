import { describe, expect, it } from 'vitest'
import { rexHalcones, torneoApertura } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError } from '@/lib/http'
import type { NewChange } from '@/lib/outbox'
import { clearResult, recordResult, updateFixture, type Fixture } from '../fixtures'
import {
  fetchMatchStats,
  fetchTournamentStats,
  hasNotes,
  matchStatsKey,
  matchStatsWithPendingChanges,
  notesInWords,
  pendingStats,
  saveMatchStats,
  tournamentStatsKey,
  type MatchStats,
  type PlayerLine,
  type StatsPlayer,
  type TournamentStats,
} from '../playerStats'
import { updateSavedData } from '../saved'
import { AMERICAN_FOOTBALL, SOCCER, sportRules } from '../sports'

const played: Fixture = { ...rexHalcones, home_score: 3, away_score: 1 }
const player = (id: number, name: string, notes: Partial<StatsPlayer> = {}): StatsPlayer => ({
  id,
  name,
  first_name: null,
  last_name: null,
  scores: 0,
  yellow_cards: 0,
  red_card: false,
  ...notes,
})
/** Ana and Beto play for Team Rex, Carla for Halcones. Nothing is noted yet. */
const sheet: MatchStats = {
  fixture_id: 21,
  teams: [
    { id: 7, team_name: 'Team Rex', players: [player(1, 'Ana'), player(2, 'Beto')] },
    { id: 8, team_name: 'Halcones', players: [player(3, 'Carla')] },
  ],
}
const line = (team: number, user: number, notes: Partial<PlayerLine> = {}): PlayerLine => ({
  team_id: team,
  user_id: user,
  scores: 0,
  yellow_cards: 0,
  red_card: false,
  ...notes,
})

let queuedCount = 0

function queued(change: NewChange): OutboxEntry {
  queuedCount += 1

  return {
    ...change,
    id: `stats-${queuedCount}`,
    idempotencyKey: `key-${queuedCount}`,
    createdAt: queuedCount,
    attempts: 0,
    status: 'pending',
  }
}

/** "Ana 2/1/0": two goals and a yellow card. */
function shown(stats: MatchStats): string[] {
  return stats.teams.flatMap((team) =>
    team.players.map(
      (each) => `${each.name} ${each.scores}/${each.yellow_cards}/${Number(each.red_card)}`,
    ),
  )
}

describe('what was noted of players', () => {
  it('is asked for with the session token, by match and by tournament', async () => {
    const lists: TournamentStats = { scorers: [], cards: [] }
    const fetchMock = mockFetch((url) =>
      jsonResponse(200, {
        success: true,
        data: url.endsWith('/fixtures/21/stats') ? sheet : lists,
      }),
    )

    expect(await fetchMatchStats('1|abc', 11, 21)).toEqual(sheet)
    expect(await fetchTournamentStats('1|abc', 11)).toEqual(lists)

    expect(fetchMock.mock.calls.map(([url]) => String(url).split('/api/v1')[1])).toEqual([
      '/tournaments/11/fixtures/21/stats',
      '/tournaments/11/stats',
    ])
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('passes errors on', async () => {
    mockFetch(() => jsonResponse(404, { success: false, message: 'Partido no encontrado.' }))

    await expect(fetchMatchStats('1|abc', 11, 99)).rejects.toBeInstanceOf(ApiError)
  })

  it('is saved by match and by tournament', () => {
    expect(matchStatsKey(21)).toBe('fixture-stats:21')
    expect(tournamentStatsKey(11)).toBe('tournament-stats:11')
  })

  it('is told in words, in each sport’s', () => {
    const soccer = sportRules(SOCCER)

    expect(notesInWords({ scores: 1, yellow_cards: 0, red_card: false }, soccer)).toBe('1 gol')
    expect(notesInWords({ scores: 2, yellow_cards: 1, red_card: false }, soccer)).toBe(
      '2 goles · amarilla',
    )
    expect(notesInWords({ scores: 0, yellow_cards: 2, red_card: false }, soccer)).toBe(
      'dos amarillas',
    )
    expect(notesInWords({ scores: 0, yellow_cards: 1, red_card: true }, soccer)).toBe(
      'amarilla · roja',
    )
    expect(notesInWords({ scores: 0, yellow_cards: 0, red_card: false }, soccer)).toBe('')
    expect(
      notesInWords({ scores: 6, yellow_cards: 0, red_card: false }, sportRules(AMERICAN_FOOTBALL)),
    ).toBe('6 puntos')
    expect(
      notesInWords({ scores: 1, yellow_cards: 0, red_card: false }, sportRules(AMERICAN_FOOTBALL)),
    ).toBe('1 punto')
  })

  it('is something as soon as a player scored or was shown a card', () => {
    expect(hasNotes(line(7, 1))).toBe(false)
    expect(hasNotes(line(7, 1, { scores: 1 }))).toBe(true)
    expect(hasNotes(line(7, 1, { yellow_cards: 1 }))).toBe(true)
    expect(hasNotes(line(7, 1, { red_card: true }))).toBe(true)
  })
})

describe('saving what a match’s players did', () => {
  it('sends only the players with something to their name', () => {
    const lines = [
      line(7, 1, { scores: 2, yellow_cards: 1 }),
      line(7, 2),
      line(8, 3, { red_card: true }),
    ]

    expect(saveMatchStats(played, lines, SOCCER)).toEqual({
      method: 'PUT',
      path: '/tournaments/11/fixtures/21/stats',
      body: {
        players: [
          { team_id: 7, user_id: 1, scores: 2, yellow_cards: 1, red_card: false },
          { team_id: 8, user_id: 3, scores: 0, yellow_cards: 0, red_card: true },
        ],
      },
      label: 'Guardar goles y tarjetas de Team Rex vs. Halcones',
    })
    // With nobody left it takes it all back.
    expect(saveMatchStats(played, [line(7, 1)], SOCCER).body).toEqual({ players: [] })
  })

  it('is named as the sport calls it', () => {
    expect(saveMatchStats(played, [], AMERICAN_FOOTBALL).label).toBe(
      'Guardar puntos por jugador de Team Rex vs. Halcones',
    )
    expect(saveMatchStats(played, [], undefined).label).toContain('goles y tarjetas')
  })

  it('shows at once, before it is sent', () => {
    const change = queued(
      saveMatchStats(played, [line(7, 1, { scores: 2 }), line(8, 3, { yellow_cards: 2 })], SOCCER),
    )

    expect(matchStatsWithPendingChanges(sheet, [], 21)).toEqual({ stats: sheet, pending: false })

    const { stats, pending } = matchStatsWithPendingChanges(sheet, [change], 21)
    expect(pending).toBe(true)
    expect(shown(stats)).toEqual(['Ana 2/0/0', 'Beto 0/0/0', 'Carla 0/2/0'])
    // The names and the order stay as the API gave them.
    expect(stats.teams.map((team) => team.team_name)).toEqual(['Team Rex', 'Halcones'])
  })

  it('replaces what was noted before, the last change last', () => {
    const noted: MatchStats = {
      ...sheet,
      teams: [
        { ...sheet.teams[0]!, players: [player(1, 'Ana', { scores: 3, red_card: true })] },
        sheet.teams[1]!,
      ],
    }
    const entries = [
      queued(saveMatchStats(played, [line(7, 1, { scores: 1 })], SOCCER)),
      queued(saveMatchStats(played, [line(8, 3, { scores: 1 })], SOCCER)),
    ]

    expect(shown(matchStatsWithPendingChanges(noted, entries, 21).stats)).toEqual([
      'Ana 0/0/0',
      'Carla 1/0/0',
    ])
  })

  it('leaves other matches and other changes alone', () => {
    const other = { ...played, id: 22 }
    const entries = [
      queued(saveMatchStats(other, [line(7, 1, { scores: 2 })], SOCCER)),
      queued(recordResult(played, { home_score: 4, away_score: 1 }, SOCCER)),
      queued(
        updateFixture(played, { match_date: '2027-01-17', match_time: null, field_name: null }),
      ),
      queued({ method: 'PUT', path: '/tournaments/11/fixtures/21/stats', label: 'Sin jugadores' }),
    ]

    expect(matchStatsWithPendingChanges(sheet, entries, 21)).toEqual({
      stats: sheet,
      pending: false,
    })
  })

  it('skips lines it cannot read', () => {
    const change = queued({
      method: 'PUT',
      path: '/tournaments/11/fixtures/21/stats',
      body: {
        players: ['Ana', { team_id: 7, user_id: 1, scores: '2' }, line(7, 2, { scores: 1 })],
      },
      label: 'Guardar',
    })

    expect(shown(matchStatsWithPendingChanges(sheet, [change], 21).stats)).toEqual([
      'Ana 0/0/0',
      'Beto 1/0/0',
      'Carla 0/0/0',
    ])
  })

  it('goes with the result: nothing is left once it is taken back or a team did not show up', () => {
    const noted = matchStatsWithPendingChanges(
      sheet,
      [queued(saveMatchStats(played, [line(7, 1, { scores: 2 })], SOCCER))],
      21,
    ).stats

    for (const change of [
      clearResult(played),
      recordResult(played, { no_show_team_id: 8 }, SOCCER),
    ]) {
      const { stats, pending } = matchStatsWithPendingChanges(noted, [queued(change)], 21)

      expect(shown(stats)).toEqual(['Ana 0/0/0', 'Beto 0/0/0', 'Carla 0/0/0'])
      expect(pending).toBe(true)
    }
  })

  it('counts the changes a tournament’s lists wait for', () => {
    const entries = [
      queued(saveMatchStats(played, [], SOCCER)),
      queued(clearResult(played)),
      queued(recordResult(played, { no_show_team_id: 7 }, SOCCER)),
      // A score doesn't change who scored.
      queued(recordResult(played, { home_score: 4, away_score: 1 }, SOCCER)),
      queued(saveMatchStats({ ...played, tournament_id: 12 }, [], SOCCER)),
    ]

    expect(pendingStats(entries, 11)).toBe(3)
    expect(pendingStats(entries, 12)).toBe(1)
    expect(pendingStats([], 11)).toBe(0)
  })
})

describe('what is saved of a match’s players', () => {
  const KEY = 'fixture-stats:21'
  const FIXTURES = 'tournament-fixtures:11'
  const saved = async () => (await readCache<MatchStats>(KEY))?.data
  const marks = async () =>
    (await readCache<Fixture[]>(FIXTURES))?.data.map((fixture) => fixture.has_stats)
  const save = (lines: PlayerLine[]) => queued(saveMatchStats(played, lines, SOCCER))

  it('becomes what the API answers, and marks the match in the schedule', async () => {
    await writeCache(FIXTURES, [played, { ...played, id: 22 }])
    const answered: MatchStats = {
      ...sheet,
      teams: [{ ...sheet.teams[0]!, players: [player(1, 'Ana', { scores: 2 })] }, sheet.teams[1]!],
    }

    await updateSavedData(save([line(7, 1, { scores: 2 })]), { success: true, data: answered })

    expect(await saved()).toEqual(answered)
    expect(await marks()).toEqual([true, undefined])

    await updateSavedData(save([]), { success: true, data: sheet })
    expect(await saved()).toEqual(sheet)
    expect(await marks()).toEqual([false, undefined])
  })

  it('takes the change itself when the answer cannot be read', async () => {
    await writeCache(KEY, sheet)
    await writeCache(FIXTURES, [played])

    await updateSavedData(save([line(8, 3, { yellow_cards: 1 })]), { success: true })

    expect(shown((await saved())!)).toEqual(['Ana 0/0/0', 'Beto 0/0/0', 'Carla 0/1/0'])
    expect(await marks()).toEqual([true])
  })

  it('is emptied with the result', async () => {
    const noted: MatchStats = {
      ...sheet,
      teams: [{ ...sheet.teams[0]!, players: [player(1, 'Ana', { scores: 2 })] }, sheet.teams[1]!],
    }

    for (const change of [
      clearResult(played),
      recordResult(played, { no_show_team_id: 8 }, SOCCER),
    ]) {
      await writeCache(KEY, noted)
      await writeCache(FIXTURES, [{ ...played, has_stats: true }])

      await updateSavedData(queued(change), { success: true })

      expect(shown((await saved())!)).toEqual(['Ana 0/0/0', 'Carla 0/0/0'])
      expect(await marks()).toEqual([false])
    }
  })

  it('stays as it is after any other change, and when nothing is saved', async () => {
    await updateSavedData(save([line(7, 1, { scores: 2 })]), { success: true })
    expect(await saved()).toBeUndefined()

    await writeCache(KEY, sheet)
    await writeCache(FIXTURES, [played])
    await updateSavedData(queued(recordResult(played, { home_score: 4, away_score: 1 }, SOCCER)), {
      success: true,
    })

    expect(await saved()).toEqual(sheet)
    expect((await readCache<Fixture[]>(FIXTURES))?.data[0]).not.toHaveProperty('has_stats')
    expect(torneoApertura.id).toBe(11)
  })
})
