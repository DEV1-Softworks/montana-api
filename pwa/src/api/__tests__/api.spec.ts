import { describe, expect, it } from 'vitest'
import {
  ana,
  anaOnRex,
  betoOnRex,
  ligaNorte,
  members,
  ok,
  teamRex,
  torneoApertura,
} from '@/__tests__/api'
import { jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import type { OutboxEntry } from '@/lib/db'
import { ApiError } from '@/lib/http'
import { login, register } from '../auth'
import { fetchLeagueTournaments, fetchLeagues } from '../leagues'
import { fetchCurrentUser } from '../profile'
import {
  dropPlayer,
  droppedPlayers,
  fetchMyTeams,
  fetchPlayerTeams,
  fetchTeam,
  fetchTeamMembers,
  forgetDroppedPlayer,
  leaveTeam,
  playerName,
} from '../teams'

describe('auth API', () => {
  it('logs in with the device id and returns the token', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, access_token: '1|abc' }))

    const token = await login({ email: 'ana@example.com', password: 'secret', deviceId: 'pwa-1' })

    expect(token).toBe('1|abc')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/login$/)
    expect(JSON.parse(String(init?.body))).toEqual({
      email: 'ana@example.com',
      password: 'secret',
      device_id: 'pwa-1',
    })
  })

  it('registers with the field names the API expects', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { success: true, access_token: '2|def' }))

    await expect(
      register({
        name: 'Ana',
        email: 'ana@example.com',
        password: 'secret',
        passwordConfirmation: 'secret',
        deviceId: 'pwa-1',
      }),
    ).resolves.toBe('2|def')

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      name: 'Ana',
      email: 'ana@example.com',
      password: 'secret',
      c_password: 'secret',
      device_id: 'pwa-1',
    })
  })
})

describe('current user API', () => {
  it('returns the signed-in user, from GET /user', async () => {
    const fetchMock = mockFetch(() => ok(ana))

    await expect(fetchCurrentUser('1|abc')).resolves.toEqual(ana)
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/user$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('returns the user before they create a profile', async () => {
    mockFetch(() => ok({ ...ana, profile: null }))

    await expect(fetchCurrentUser('1|abc')).resolves.toEqual({ ...ana, profile: null })
  })

  it('passes errors on', async () => {
    mockFetch(() => jsonResponse(500))

    await expect(fetchCurrentUser('1|abc')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('teams API', () => {
  it('returns the teams the user captains', async () => {
    const fetchMock = mockFetch(() => ok([teamRex]))

    await expect(fetchMyTeams('1|abc')).resolves.toEqual([teamRex])

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/teams$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('returns one team', async () => {
    const fetchMock = mockFetch(() => ok(teamRex))

    await expect(fetchTeam('1|abc', 7)).resolves.toEqual(teamRex)
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/teams\/7$/)
  })

  it('returns null for a team that does not exist', async () => {
    mockFetch(() => jsonResponse(404, { success: false, message: 'No se encontró el equipo.' }))

    await expect(fetchTeam('1|abc', 7)).resolves.toBeNull()
  })

  it('passes other errors on', async () => {
    mockFetch(() => jsonResponse(500))

    await expect(fetchTeam('1|abc', 7)).rejects.toBeInstanceOf(ApiError)
  })

  it('returns the players, which the API sends under `members`', async () => {
    const fetchMock = mockFetch(() => members([anaOnRex, betoOnRex]))

    await expect(fetchTeamMembers('1|abc', 7)).resolves.toEqual([anaOnRex, betoOnRex])
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/teams\/7\/members$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('names a player by their profile, or by their account without one', () => {
    expect(playerName(anaOnRex)).toBe('Ana López')
    expect(playerName(betoOnRex)).toBe('beto99')
    expect(
      playerName({ ...anaOnRex, user: { ...anaOnRex.user, first_name: ' Ana ', last_name: null } }),
    ).toBe('Ana')
    expect(
      playerName({ ...anaOnRex, user: { ...anaOnRex.user, first_name: ' ', last_name: '' } }),
    ).toBe('Ana')
  })
})

describe('player teams API', () => {
  it('returns the teams the user plays on, from GET /user/teams', async () => {
    const fetchMock = mockFetch(() => ok([teamRex]))

    await expect(fetchPlayerTeams('1|abc')).resolves.toEqual([teamRex])
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/user\/teams$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })
})

describe('leagues API', () => {
  it('returns the leagues', async () => {
    const fetchMock = mockFetch(() => ok([ligaNorte]))

    await expect(fetchLeagues('1|abc')).resolves.toEqual([ligaNorte])

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/leagues$/)
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
  })

  it('returns the tournaments of one league', async () => {
    const fetchMock = mockFetch(() => ok([torneoApertura]))

    await expect(fetchLeagueTournaments('1|abc', 3)).resolves.toEqual([torneoApertura])

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/leagues\/3\/tournaments$/)
  })
})

describe('dropping a player', () => {
  /** How the outbox stores a change. */
  function queued(change: Pick<OutboxEntry, 'path' | 'body'>): OutboxEntry {
    return {
      method: 'POST',
      label: 'Cambio',
      id: 'x',
      idempotencyKey: 'k',
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      ...change,
    }
  }

  it('describes the change for the outbox', () => {
    expect(dropPlayer(7, anaOnRex, 'Team Rex')).toEqual({
      method: 'POST',
      path: '/teams/members/drop',
      body: { team_id: 7, user_id: 1 },
      label: 'Quitar a Ana López de Team Rex',
    })
    expect(dropPlayer(7, betoOnRex).label).toBe('Quitar a beto99 del equipo')
  })

  it('describes leaving a team as dropping oneself', () => {
    expect(leaveTeam(7, 1, 'Team Rex')).toEqual({
      method: 'POST',
      path: '/teams/members/drop',
      body: { team_id: 7, user_id: 1 },
      label: 'Salir de Team Rex',
    })
    expect(leaveTeam(7, 1).label).toBe('Salir del equipo')
  })

  it('finds the players queued changes drop from a team', () => {
    const entries = [
      queued(dropPlayer(7, anaOnRex)),
      queued(dropPlayer(8, betoOnRex)),
      queued({ path: '/teams', body: { team_id: 7, user_id: 2 } }),
      queued({ path: '/teams/members/drop', body: { team_id: 7 } }),
      queued({ path: '/teams/members/drop', body: null }),
    ]

    expect(droppedPlayers(entries, 7)).toEqual(new Set([1]))
    expect(droppedPlayers(entries, 8)).toEqual(new Set([2]))
  })

  it('takes a dropped player off the saved roster once the API drops them', async () => {
    const saved = await writeCache('team-members:7', [anaOnRex, betoOnRex])
    await writeCache('team-members:8', [anaOnRex])

    await forgetDroppedPlayer(queued(dropPlayer(7, anaOnRex)))
    await forgetDroppedPlayer(queued({ path: '/teams', body: { team_id: 7, user_id: 2 } }))

    await expect(readCache('team-members:7')).resolves.toEqual({
      key: 'team-members:7',
      data: [betoOnRex],
      storedAt: saved.storedAt,
    })
    await expect(readCache('team-members:8')).resolves.toMatchObject({ data: [anaOnRex] })
  })

  it('takes a team the signed-in user left off their saved teams', async () => {
    const halcones = { ...teamRex, id: 8, team_name: 'Halcones' }
    await writeCache('me', ana)
    await writeCache('player-teams', [teamRex, halcones])

    // Someone else dropped from Rex: Ana still plays on it.
    await forgetDroppedPlayer(queued(dropPlayer(7, betoOnRex)))
    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [teamRex, halcones] })

    await forgetDroppedPlayer(queued(leaveTeam(7, ana.id)))
    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [halcones] })
  })

  it('leaves the saved teams alone when it does not know who is signed in', async () => {
    await writeCache('player-teams', [teamRex])

    await forgetDroppedPlayer(queued(leaveTeam(7, ana.id)))

    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [teamRex] })
  })
})
