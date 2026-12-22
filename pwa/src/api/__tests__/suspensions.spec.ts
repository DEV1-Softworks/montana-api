import { describe, expect, it } from 'vitest'
import { rexHalcones } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { postponeFixture, recordResult } from '../fixtures'
import { saveMatchStats } from '../playerStats'
import { AMERICAN_FOOTBALL, SOCCER } from '../sports'
import {
  DEFAULT_YELLOW_CARD_LIMIT,
  fetchMySuspensions,
  fetchTeamSuspensions,
  isOwnSuspension,
  markSuspensionSeen,
  matchesToMissInWords,
  MY_SUSPENSIONS_KEY,
  NO_YELLOW_CARD_LIMIT,
  pendingSuspensionChanges,
  readSeenSuspensions,
  SEEN_SUSPENSIONS_KEY,
  suspensionInWords,
  suspensionKey,
  suspensionNotices,
  suspensionRule,
  teamSuspensionsKey,
  YELLOW_CARD_LIMITS,
  type MySuspension,
  type TeamSuspension,
} from '../suspensions'

const beto = { id: 2, name: 'beto99', first_name: null, last_name: null }
const apertura = { id: 11, league_id: 3, tournament_name: 'Apertura 2027' }

let queuedCount = 0

/** A change as the outbox keeps it while it waits to be sent. */
function queued(change: NewChange): OutboxEntry {
  queuedCount += 1

  return {
    ...change,
    id: `change-${queuedCount}`,
    idempotencyKey: `key-${queuedCount}`,
    createdAt: queuedCount,
    attempts: 0,
    status: 'pending',
  }
}

describe('the limit of yellow cards a tournament can have', () => {
  it('goes from 2 to 10, as the API takes it, or never', () => {
    expect(YELLOW_CARD_LIMITS.map(({ value }) => value)).toEqual([
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      NO_YELLOW_CARD_LIMIT,
    ])
    expect(YELLOW_CARD_LIMITS[0]?.label).toBe('2 amarillas')
    expect(YELLOW_CARD_LIMITS.at(-1)?.label).toBe('Nunca: las amarillas no suspenden')
  })

  it('offers the one a new tournament starts with', () => {
    expect(DEFAULT_YELLOW_CARD_LIMIT).toBe(5)
    expect(YELLOW_CARD_LIMITS.some(({ value }) => value === DEFAULT_YELLOW_CARD_LIMIT)).toBe(true)
  })
})

describe('a suspension in words', () => {
  it('says how many matches and why', () => {
    expect(suspensionInWords({ matches: 1, reasons: ['sent_off'] })).toBe('1 partido · expulsión')
    expect(suspensionInWords({ matches: 1, reasons: ['yellow_cards'] })).toBe(
      '1 partido · acumulación de amarillas',
    )
    expect(suspensionInWords({ matches: 2, reasons: ['sent_off', 'yellow_cards'] })).toBe(
      '2 partidos · expulsión y acumulación de amarillas',
    )
  })

  it('leaves out a reason this version does not know', () => {
    expect(suspensionInWords({ matches: 3, reasons: ['sent_off', 'report'] })).toBe(
      '3 partidos · expulsión',
    )
    expect(suspensionInWords({ matches: 1, reasons: ['report'] })).toBe('1 partido')
    expect(suspensionInWords({ matches: 1, reasons: [] })).toBe('1 partido')
  })
})

describe('what suspends a player in a tournament', () => {
  it('is a sending-off, and every so many yellow cards', () => {
    expect(suspensionRule({ sport: SOCCER, yellow_card_limit: 5 })).toBe(
      'Suspensiones: un partido por expulsión, y uno cada 5 amarillas acumuladas.',
    )
    expect(suspensionRule({ sport: SOCCER, yellow_card_limit: 3 })).toContain('cada 3 amarillas')
  })

  it('is only a sending-off where yellow cards never add up', () => {
    expect(suspensionRule({ sport: SOCCER, yellow_card_limit: null })).toBe(
      'Suspensiones: un partido por expulsión. Las amarillas no se acumulan.',
    )
  })

  it('is nothing in American football, whatever the tournament says', () => {
    expect(suspensionRule({ sport: AMERICAN_FOOTBALL, yellow_card_limit: null })).toBeNull()
    expect(suspensionRule({ sport: AMERICAN_FOOTBALL, yellow_card_limit: 5 })).toBeNull()
    expect(suspensionRule({ sport: AMERICAN_FOOTBALL })).toBeNull()
  })

  it('is not said of a tournament saved before the API told its limit', () => {
    expect(suspensionRule({ sport: SOCCER })).toBeNull()
    expect(suspensionRule({})).toBeNull()
  })
})

describe('a team’s suspended players', () => {
  it('are asked for with the session, and saved by team', async () => {
    const suspended: TeamSuspension[] = [
      { tournament: apertura, player: beto, matches: 1, reasons: ['sent_off'] },
    ]
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: suspended }))

    await expect(fetchTeamSuspensions('1|abc', 7)).resolves.toEqual(suspended)

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/teams\/7\/suspensions$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    expect(teamSuspensionsKey(7)).toBe('team-suspensions:7')
    expect(teamSuspensionsKey(8)).not.toBe(teamSuspensionsKey(7))
  })
})

describe('the changes that can suspend a player, waiting to be sent', () => {
  const played = { ...rexHalcones, home_score: 3, away_score: 1 }
  const cards = [{ team_id: 7, user_id: 2, scores: 0, yellow_cards: 0, red_card: true }]

  it('are the cards noted in the tournament’s matches and their results', () => {
    const entries = [
      queued(saveMatchStats(played, cards, SOCCER)),
      queued(recordResult(rexHalcones, { home_score: 3, away_score: 1 }, SOCCER)),
    ]

    expect(pendingSuspensionChanges(entries, 11)).toBe(2)
    expect(pendingSuspensionChanges([], 11)).toBe(0)
  })

  it('are not those of another tournament, nor other changes of this one', () => {
    const entries = [
      queued(saveMatchStats({ ...played, tournament_id: 12 }, cards, SOCCER)),
      queued(postponeFixture(rexHalcones)),
      queued({ method: 'DELETE', path: '/tournaments/11/fixtures', label: 'Eliminar' }),
    ]

    expect(pendingSuspensionChanges(entries, 11)).toBe(0)
    expect(pendingSuspensionChanges(entries, 12)).toBe(1)
    // Tournament 1 isn't tournament 11.
    expect(pendingSuspensionChanges(entries, 1)).toBe(0)
  })
})

describe('the changes that can suspend a player in any tournament', () => {
  const played = { ...rexHalcones, home_score: 3, away_score: 1 }
  const cards = [{ team_id: 7, user_id: 2, scores: 0, yellow_cards: 0, red_card: true }]

  it('are the cards and results of them all', () => {
    const entries = [
      queued(saveMatchStats(played, cards, SOCCER)),
      queued(saveMatchStats({ ...played, tournament_id: 12 }, cards, SOCCER)),
      queued(recordResult(rexHalcones, { home_score: 3, away_score: 1 }, SOCCER)),
      queued(postponeFixture(rexHalcones)),
      queued({ method: 'DELETE', path: '/tournaments/11/fixtures', label: 'Eliminar' }),
    ]

    expect(pendingSuspensionChanges(entries)).toBe(3)
    expect(pendingSuspensionChanges([])).toBe(0)
  })
})

describe('the user’s own suspensions', () => {
  /** A match to miss with Team Rex in Apertura 2027, for a red card in match 21. */
  const mine = (fields: Partial<MySuspension> = {}): MySuspension => ({
    tournament: apertura,
    team: { id: 7, team_name: 'Team Rex' },
    matches: 1,
    reasons: ['sent_off'],
    fixture_id: 21,
    ...fields,
  })
  const withHalcones = mine({ team: { id: 8, team_name: 'Halcones' } })

  it('are asked for with the session, and saved under one key', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: [mine()] }))

    await expect(fetchMySuspensions('1|abc')).resolves.toEqual([mine()])

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/user\/suspensions$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    expect(MY_SUSPENSIONS_KEY).toBe('my-suspensions')
  })

  it('are told once each, leaving out the ones the user saw', () => {
    expect(suspensionNotices([mine(), withHalcones], [])).toEqual([mine(), withHalcones])
    expect(suspensionNotices([mine(), withHalcones], [suspensionKey(mine())])).toEqual([
      withHalcones,
    ])
    expect(suspensionNotices([], [suspensionKey(mine())])).toEqual([])
  })

  it('are told apart by tournament, team and the match where they were earned', () => {
    expect(suspensionKey(mine())).toBe('11:7:21')
    expect(suspensionKey(withHalcones)).toBe('11:8:21')
    expect(suspensionKey(mine({ tournament: { ...apertura, id: 12 } }))).toBe('12:7:21')
  })

  it('are news again when the player is suspended for another match’s cards', () => {
    const seen = [suspensionKey(mine())]

    expect(suspensionNotices([mine({ fixture_id: 25 })], seen)).toHaveLength(1)
  })

  it('are the same news while the matches to miss go down', () => {
    const two = mine({ matches: 2, reasons: ['sent_off', 'yellow_cards'] })
    const oneLeft = mine({ matches: 1, reasons: ['yellow_cards'] })

    expect(suspensionKey(oneLeft)).toBe(suspensionKey(two))
    expect(suspensionNotices([oneLeft], [suspensionKey(two)])).toEqual([])
  })

  it('say how many matches are missed', () => {
    expect(matchesToMissInWords(mine())).toBe(
      'Te pierdes el próximo partido del equipo en el torneo.',
    )
    expect(matchesToMissInWords(mine({ matches: 2 }))).toBe(
      'Te pierdes los próximos 2 partidos del equipo en el torneo.',
    )
  })
})

describe('the suspensions of the players of a team the user captains', () => {
  /** Beto, of Team Rex, which the user captains: a red card in match 21. */
  const ofBeto = (fields: Partial<MySuspension> = {}): MySuspension => ({
    tournament: apertura,
    team: { id: 7, team_name: 'Team Rex' },
    player: beto,
    matches: 1,
    reasons: ['sent_off'],
    fixture_id: 21,
    own: false,
    ...fields,
  })
  const own = ofBeto({ own: true })

  it('are told apart from the user’s own', () => {
    expect(isOwnSuspension(ofBeto())).toBe(false)
    expect(isOwnSuspension(own)).toBe(true)
    // A copy saved when the API only told of the user's own.
    expect(isOwnSuspension({})).toBe(true)
  })

  it('are told once for each player', () => {
    const ofCarla = ofBeto({ player: { ...beto, id: 3, name: 'carla7' } })

    expect(suspensionKey(ofBeto())).toBe('11:7:21:2')
    expect(suspensionKey(ofCarla)).toBe('11:7:21:3')
    // The captain's own, earned in the same match, is another notice.
    expect(suspensionKey(own)).toBe('11:7:21')
    expect(suspensionNotices([own, ofBeto(), ofCarla], ['11:7:21', '11:7:21:2'])).toEqual([ofCarla])
  })

  it('are news again when the player is suspended for another match’s cards', () => {
    expect(suspensionNotices([ofBeto({ fixture_id: 25 })], [suspensionKey(ofBeto())])).toHaveLength(
      1,
    )
  })

  it('say which team’s matches the player misses', () => {
    expect(matchesToMissInWords(ofBeto())).toBe(
      'Se pierde el próximo partido de Team Rex en el torneo.',
    )
    expect(matchesToMissInWords(ofBeto({ matches: 2 }))).toBe(
      'Se pierde los próximos 2 partidos de Team Rex en el torneo.',
    )
    expect(matchesToMissInWords(own)).toBe('Te pierdes el próximo partido del equipo en el torneo.')
  })

  it('are remembered and forgotten like the user’s own', async () => {
    const ofCarla = ofBeto({ player: { ...beto, id: 3, name: 'carla7' } })

    await markSuspensionSeen(suspensionKey(ofBeto()), [own, ofBeto(), ofCarla])
    await expect(markSuspensionSeen(suspensionKey(own), [own, ofBeto(), ofCarla])).resolves.toEqual(
      ['11:7:21:2', '11:7:21'],
    )
    // Beto missed his match.
    await expect(markSuspensionSeen(suspensionKey(ofCarla), [own, ofCarla])).resolves.toEqual([
      '11:7:21',
      '11:7:21:3',
    ])
  })
})

describe('the suspensions the user has seen', () => {
  const mine = (fixtureId: number): MySuspension => ({
    tournament: apertura,
    team: { id: 7, team_name: 'Team Rex' },
    matches: 1,
    reasons: ['sent_off'],
    fixture_id: fixtureId,
  })

  it('are none until one is seen', async () => {
    await expect(readSeenSuspensions()).resolves.toEqual([])
  })

  it('are remembered on the device, once each', async () => {
    const listed = [mine(21), mine(22)]

    await expect(markSuspensionSeen('11:7:21', listed)).resolves.toEqual(['11:7:21'])
    await markSuspensionSeen('11:7:21', listed)
    await markSuspensionSeen('11:7:22', listed)

    await expect(readSeenSuspensions()).resolves.toEqual(['11:7:21', '11:7:22'])
    expect((await readCache<string[]>(SEEN_SUSPENSIONS_KEY))?.data).toHaveLength(2)
  })

  it('forget the ones that are over', async () => {
    await writeCache(SEEN_SUSPENSIONS_KEY, ['11:7:9', '11:7:21'])

    await expect(markSuspensionSeen('11:7:22', [mine(22)])).resolves.toEqual(['11:7:22'])
  })
})
