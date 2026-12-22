import { describe, expect, it } from 'vitest'
import { rexHalcones } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import type { OutboxEntry } from '@/lib/db'
import type { NewChange } from '@/lib/outbox'
import { postponeFixture, recordResult } from '../fixtures'
import { saveMatchStats } from '../playerStats'
import { AMERICAN_FOOTBALL, SOCCER } from '../sports'
import {
  DEFAULT_YELLOW_CARD_LIMIT,
  fetchTeamSuspensions,
  NO_YELLOW_CARD_LIMIT,
  pendingSuspensionChanges,
  suspensionInWords,
  suspensionRule,
  teamSuspensionsKey,
  YELLOW_CARD_LIMITS,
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
