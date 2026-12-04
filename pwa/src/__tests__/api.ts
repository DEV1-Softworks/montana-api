import type { League, Tournament } from '@/api/leagues'
import type { CurrentUser } from '@/api/profile'
import type { Team } from '@/api/teams'
import { API_BASE_URL } from '@/lib/http'
import { jsonResponse, mockFetch } from './helpers'

export const ana: CurrentUser = {
  id: 1,
  name: 'Ana',
  email: 'ana@example.com',
  profile: { first_name: 'Ana', last_name: 'López', birth_date: '1990-01-01', phone: '5555555555' },
}

export const teamRex: Team = {
  id: 7,
  team_name: 'Team Rex',
  team_logo: null,
  foundation_date: '2023-08-19 00:00:00',
  brochure: null,
}

export const ligaNorte: League = {
  id: 3,
  league_name: 'Liga Norte',
  address: 'Av. Siempre Viva 742, Monterrey',
  latitude: '25.6866',
  longitude: '-100.3161',
}

export const torneoApertura: Tournament = {
  id: 11,
  league_id: 3,
  tournament_name: 'Apertura 2027',
  description: 'Torneo de 8 jornadas.',
  rules_url: 'https://example.com/reglamento.pdf',
}

export function ok(data: unknown): Response {
  return jsonResponse(200, { success: true, data })
}

type Answer = (init: RequestInit) => Response | Promise<Response>

/**
 * A fake Montana API that answers every endpoint the app uses with
 * realistic data. Tests replace an endpoint's answer by its path, e.g.
 * `{ '/teams': () => ok([teamRex]) }`.
 */
export function fakeApi(answers: Record<string, Answer> = {}) {
  return mockFetch((url, init) => {
    const path = url.startsWith(API_BASE_URL) ? url.slice(API_BASE_URL.length) : url
    const answer = answers[path]

    if (answer) {
      return answer(init)
    }

    if (path === '/login' || path === '/register') {
      return jsonResponse(200, { success: true, access_token: '1|abc' })
    }

    if (path === '/logout') {
      return jsonResponse(200, { success: true })
    }

    if (path === '/user/profile') {
      return ok(ana)
    }

    if (path === '/teams' || path === '/leagues' || /^\/leagues\/\d+\/tournaments$/.test(path)) {
      return ok([])
    }

    return jsonResponse(404, { success: false, message: 'No encontrado.' })
  })
}
