import { describe, expect, it } from 'vitest'
import { rexHalcones } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import {
  fetchMovedFixtures,
  markMoveSeen,
  moveKey,
  moveNotices,
  MOVED_FIXTURES_KEY,
  readSeenMoves,
  SEEN_MOVES_KEY,
} from '../movedFixtures'
import type { TeamFixture } from '../teamFixtures'

/** Midday on January 10, in every time zone a league can be in. */
const NOW = new Date('2027-01-10T18:00:00Z')
const was = { match_date: '2027-01-16', match_time: '18:30', field_name: 'Cancha 2' }

/** A match of Apertura 2027 moved one day on, from Saturday the 16th. */
function moved(id: number, fields: Partial<TeamFixture> = {}): TeamFixture {
  return {
    ...rexHalcones,
    ...was,
    id,
    match_date: '2027-01-17',
    moved_at: '2027-01-10T15:00:00.000000Z',
    moved_from: was,
    tournament: { id: 11, league_id: 3, tournament_name: 'Apertura 2027', sport: 1 },
    ...fields,
  }
}

describe('the moved matches of the user’s teams', () => {
  it('are asked for with the session, and saved under one key', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: [moved(21)] }))

    await expect(fetchMovedFixtures('1|abc')).resolves.toEqual([moved(21)])

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/user\/moved-fixtures$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    expect(MOVED_FIXTURES_KEY).toBe('moved-fixtures')
  })

  it('are told once each, with what changed', () => {
    expect(moveNotices([moved(21), moved(22)], [], NOW)).toEqual([
      {
        key: '21:2027-01-10T15:00:00.000000Z',
        fixture: moved(21),
        move: { summary: 'Cambió de día', before: 'sábado, 16 de enero · 18:30 · Cancha 2' },
      },
      expect.objectContaining({ key: '22:2027-01-10T15:00:00.000000Z' }),
    ])
  })

  it('leave out the ones the user saw', () => {
    const seen = [moveKey(moved(21))]

    expect(moveNotices([moved(21), moved(22)], seen, NOW).map(({ fixture }) => fixture.id)).toEqual(
      [22],
    )
  })

  it('are news again when the match moves again', () => {
    const seen = [moveKey(moved(21))]
    const again = moved(21, { match_date: '2027-01-18', moved_at: '2027-01-11T09:00:00.000000Z' })

    expect(moveNotices([again], seen, NOW)).toHaveLength(1)
  })

  it('leave out matches that were played, or whose day passed', () => {
    const fixtures = [
      moved(21, { home_score: 2, away_score: 1 }),
      moved(22, { match_date: '2027-01-09' }),
      moved(23, { moved_at: null, moved_from: null }),
    ]

    expect(moveNotices(fixtures, [], NOW)).toEqual([])
    expect(moveKey(fixtures[2]!)).toBe('23:')
  })

  it('include the postponed ones, whenever their day was', () => {
    const postponed = moved(21, {
      match_date: '2027-01-09',
      moved_at: null,
      moved_from: null,
      postponed_at: '2027-01-10T15:00:00.000000Z',
    })

    expect(moveNotices([postponed], [], NOW)).toEqual([
      {
        key: '21:p2027-01-10T15:00:00.000000Z',
        fixture: postponed,
        move: { summary: 'Pospuesto', before: 'sábado, 9 de enero · 18:30 · Cancha 2' },
      },
    ])
    expect(moveNotices([{ ...postponed, home_score: 2, away_score: 1 }], [], NOW)).toEqual([])
  })

  it('are news again when a moved match is postponed, and when it gets a day after that', () => {
    const at = '2027-01-10T15:00:00.000000Z'
    const first = moved(21)
    const postponed = moved(21, { postponed_at: at })
    const back = moved(21, { match_date: '2027-01-30', moved_at: '2027-01-12T09:00:00.000000Z' })

    // Postponed at the very moment it had moved: still another notice.
    expect(moveKey(postponed)).not.toBe(moveKey(first))
    expect(moveNotices([postponed], [moveKey(first)], NOW)).toHaveLength(1)
    expect(moveNotices([back], [moveKey(first), moveKey(postponed)], NOW)).toHaveLength(1)
    expect(moveNotices([postponed], [moveKey(postponed)], NOW)).toEqual([])
  })

  it('go by the day at each match’s field, not by this phone’s', () => {
    const inLeague = (id: number, timezone: string) =>
      moved(id, { tournament: { ...moved(id).tournament, timezone } })
    const fixtures = [
      inLeague(21, 'America/Cancun'),
      inLeague(22, 'America/Mexico_City'),
      inLeague(23, 'America/Tijuana'),
      // Saved before the API told its time zone: in the centre's.
      moved(24),
    ]
    const told = (at: string) =>
      moveNotices(fixtures, [], new Date(at)).map(({ fixture }) => fixture.id)

    // The 17th, the day of the match, everywhere.
    expect(told('2027-01-18T04:59:00Z')).toEqual([21, 22, 23, 24])
    // Midnight in Cancún: its day passed there, and nowhere else.
    expect(told('2027-01-18T05:00:00Z')).toEqual([22, 23, 24])
    expect(told('2027-01-18T06:00:00Z')).toEqual([23])
    expect(told('2027-01-18T08:00:00Z')).toEqual([])
  })

  it('go by now when no moment is given', () => {
    expect(moveNotices([moved(21, { match_date: '2099-01-17' })], [])).toHaveLength(1)
    expect(moveNotices([moved(21, { match_date: '2020-01-17' })], [])).toEqual([])
  })
})

describe('the moves the user has seen', () => {
  it('are none until one is seen', async () => {
    await expect(readSeenMoves()).resolves.toEqual([])
  })

  it('are remembered on the device, once each', async () => {
    const listed = [moved(21), moved(22)]

    await expect(markMoveSeen(moveKey(moved(21)), listed)).resolves.toEqual([moveKey(moved(21))])
    await markMoveSeen(moveKey(moved(21)), listed)
    await markMoveSeen(moveKey(moved(22)), listed)

    await expect(readSeenMoves()).resolves.toEqual([moveKey(moved(21)), moveKey(moved(22))])
    expect((await readCache<string[]>(SEEN_MOVES_KEY))?.data).toHaveLength(2)
  })

  it('forget the ones no longer listed', async () => {
    await writeCache(SEEN_MOVES_KEY, ['9:old', moveKey(moved(21))])

    await expect(markMoveSeen(moveKey(moved(22)), [moved(22)])).resolves.toEqual([
      moveKey(moved(22)),
    ])
  })
})
