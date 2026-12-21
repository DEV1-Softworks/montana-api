import { describe, expect, it } from 'vitest'
import { rexHalcones } from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { ApiError } from '@/lib/http'
import {
  fetchPublicTournament,
  publicTournamentKey,
  type PublicTournament,
} from '../publicTournament'

const TOKEN = 'k3x9v2m7q1w8e5r4t6y0u3i9o2p5a7s1'

const shared: PublicTournament = {
  tournament: {
    tournament_name: 'Apertura 2027',
    sport: 1,
    description: 'Torneo de 8 jornadas.',
    rules_url: 'https://example.com/reglamento.pdf',
    start_date: '2027-01-16',
    format: 1,
    league_name: 'Liga Norte',
  },
  fixtures: [rexHalcones],
  standings: [],
}

describe('a shared tournament', () => {
  it('is saved on the device under its link, not under an account', () => {
    expect(publicTournamentKey(TOKEN)).toBe(`public-tournament:${TOKEN}`)
  })

  it('is asked for by its token alone, with no session', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, data: shared }))

    await expect(fetchPublicTournament(TOKEN)).resolves.toEqual(shared)

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      new RegExp(`/public/tournaments/${TOKEN}$`),
    )
    expect(sentHeaders(fetchMock)).not.toHaveProperty('Authorization')
  })

  it('says so when the link is no longer there', async () => {
    mockFetch(() => jsonResponse(404, { success: false, message: 'Torneo no encontrado.' }))

    await expect(fetchPublicTournament(TOKEN)).rejects.toBeInstanceOf(ApiError)
  })
})
