import type { Fixture } from '@/api/fixtures'
import type { League, Tournament } from '@/api/leagues'
import type { CurrentUser } from '@/api/profile'
import type { Team, TeamMember } from '@/api/teams'
import { API_BASE_URL } from '@/lib/http'
import { jsonResponse, mockFetch } from './helpers'

export const ana: CurrentUser = {
  id: 1,
  name: 'Ana',
  email: 'ana@example.com',
  profile: {
    first_name: 'Ana',
    last_name: 'López',
    birth_date: '1990-01-01',
    phone: '5555555555',
    // O+, Femenino, Mexico, Nuevo León.
    bloodtype: 7,
    gender: 2,
    country: 52,
    state: 19,
  },
}

export const teamRex: Team = {
  id: 7,
  team_name: 'Team Rex',
  sport: 1,
  // Male.
  branch: 1,
  team_logo: null,
  foundation_date: '2023-08-19 00:00:00',
  brochure: null,
}

/** Ana has a profile, so the API sends her full name. */
export const anaOnRex: TeamMember = {
  team_id: 7,
  user_id: 1,
  user: { id: 1, name: 'Ana', first_name: 'Ana', last_name: 'López' },
}

/** Beto has no profile yet: only his account name is known. */
export const betoOnRex: TeamMember = {
  team_id: 7,
  user_id: 2,
  user: { id: 2, name: 'beto99', first_name: null, last_name: null },
}

/** Someone else is responsible for Liga Norte: Ana (id 1) only looks at it. */
export const ligaNorte: League = {
  id: 3,
  responsible_user_id: 9,
  league_name: 'Liga Norte',
  address: 'Av. Siempre Viva 742, Monterrey',
  latitude: '25.6866',
  longitude: '-100.3161',
}

export const torneoApertura: Tournament = {
  id: 11,
  league_id: 3,
  tournament_name: 'Apertura 2027',
  sport: 1,
  // Male.
  branch: 1,
  description: 'Torneo de 8 jornadas.',
  rules_url: 'https://example.com/reglamento.pdf',
  start_date: '2027-01-16',
  // Every team plays every other once, in one group.
  format: 1,
  group_count: 1,
  // A player misses a match at every fifth yellow card.
  yellow_card_limit: 5,
}

/**
 * Apertura 2027 as a device saved it before the API told how many yellow
 * cards suspend a player: nothing is known of its limit.
 */
export const aperturaWithoutLimit: Tournament = (() => {
  const older = { ...torneoApertura }
  delete older.yellow_card_limit

  return older
})()

/** The first match of Apertura 2027, with no time, field or result yet. */
export const rexHalcones: Fixture = {
  id: 21,
  tournament_id: 11,
  round: 1,
  stage: 1,
  bracket_position: null,
  leg: 0,
  match_date: '2027-01-16',
  match_time: null,
  field_name: null,
  home_score: null,
  away_score: null,
  home_penalties: null,
  away_penalties: null,
  no_show_team_id: null,
  home_team: { id: 7, team_name: 'Team Rex' },
  away_team: { id: 8, team_name: 'Halcones' },
}

export function ok(data: unknown): Response {
  return jsonResponse(200, { success: true, data })
}

/** How the API answers the members list (under `members`, not `data`). */
export function members(list: TeamMember[]): Response {
  return jsonResponse(200, { success: true, members: list })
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

    const invitations = /^\/teams\/(\d+)\/invitations(\/\d+)?$/.exec(path)

    if (invitations && init.method === 'POST') {
      const userId = (JSON.parse(String(init.body)) as { user_id: number }).user_id

      return jsonResponse(200, {
        success: true,
        message: 'Invitación enviada. Se unirá al equipo cuando la acepte.',
        data: { id: 1, team_id: Number(invitations[1]), user_id: userId },
      })
    }

    if (invitations && init.method === 'DELETE') {
      return jsonResponse(200, { success: true, message: 'Invitación cancelada.' })
    }

    if (invitations || path === '/user/invitations') {
      return ok([])
    }

    if (/^\/user\/invitations\/\d+$/.test(path)) {
      return init.method === 'PUT'
        ? jsonResponse(200, { success: true, message: 'Ya juegas en Team Rex.', data: teamRex })
        : jsonResponse(200, { success: true, message: 'Invitación rechazada.' })
    }

    if (path === '/teams/members/drop') {
      return jsonResponse(200, {
        success: true,
        message: 'Usuario eliminado del equipo correctamente.',
      })
    }

    if (path === '/user') {
      return ok(ana)
    }

    if (path === '/user/profile' && init.method === 'POST') {
      return jsonResponse(200, {
        success: true,
        message: 'Perfil actualizado correctamente.',
        data: { ...ana, profile: JSON.parse(String(init.body)) },
      })
    }

    if (
      path === '/teams' ||
      path === '/user/teams' ||
      path === '/user/moved-fixtures' ||
      path === '/user/suspensions' ||
      path === '/leagues' ||
      /^\/leagues\/\d+\/tournaments$/.test(path)
    ) {
      return ok([])
    }

    if (/^\/tournaments\/\d+\/teams(\/\d+)?$/.test(path)) {
      return init.method === 'POST' || init.method === 'DELETE'
        ? jsonResponse(200, { success: true, message: 'Listo.' })
        : ok([])
    }

    if (/^\/tournaments\/\d+\/standings$/.test(path)) {
      return ok([])
    }

    if (/^\/tournaments\/\d+\/fixtures(\/\d+(\/result)?)?$/.test(path)) {
      return init.method === 'DELETE' || init.method === 'PUT'
        ? jsonResponse(200, { success: true, message: 'Listo.' })
        : ok([])
    }

    if (/^\/teams\/\d+\/suspensions$/.test(path)) {
      return ok([])
    }

    if (/^\/teams\/\d+\/fixtures$/.test(path)) {
      return ok([])
    }

    if (/^\/teams\/\d+\/members$/.test(path)) {
      return members([])
    }

    return jsonResponse(404, { success: false, message: 'No encontrado.' })
  })
}
