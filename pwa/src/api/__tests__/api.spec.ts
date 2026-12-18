import { describe, expect, it } from 'vitest'
import { isProxy, reactive } from 'vue'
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
import {
  fetchCurrentUser,
  lookUpUser,
  profileBeingSaved,
  rememberSavedProfile,
  saveProfile,
  type ProfileFields,
  type PublicUser,
} from '../profile'
import { updateSavedData } from '../saved'
import {
  addPlayer,
  createTeam,
  deleteTeam,
  dropPlayer,
  droppedPlayers,
  fetchMyTeams,
  fetchPlayerTeams,
  fetchTeam,
  fetchTeamMembers,
  forgetDroppedPlayer,
  leaveTeam,
  playerName,
  rememberAddedPlayer,
  rememberCreatedTeam,
  rosterWithPendingChanges,
  teamsBeingCreated,
  teamsWithPendingChanges,
  updateSavedTeams,
  updateTeam,
  type TeamMember,
} from '../teams'

/** A team created on the device, and as the API answers once it creates it. */
const nuevos = { team_name: 'Halcones', sport: 1, foundation_date: '2026-12-05' }
const halconesCreated = {
  ...teamRex,
  id: 12,
  team_name: 'Halcones',
  foundation_date: '2026-12-05 00:00:00',
}

/** Someone the captain finds by email. */
const dani: PublicUser = { id: 4, name: 'dani', first_name: 'Daniela', last_name: 'Soto' }
const daniOnRex: TeamMember = { team_id: 7, user_id: 4, user: dani }

/** How the outbox stores a change. */
function queued(change: Pick<OutboxEntry, 'path' | 'body'> & Partial<OutboxEntry>): OutboxEntry {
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

describe('user lookup API', () => {
  it('finds someone by email, sent in the body of a POST', async () => {
    const fetchMock = mockFetch(() => ok(dani))

    await expect(lookUpUser('1|abc', 'dani@example.com')).resolves.toEqual(dani)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/users\/lookup$/)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'dani@example.com' })
    expect(sentHeaders(fetchMock).Authorization).toBe('Bearer 1|abc')
    // A read: it is never queued, so it doesn't need an Idempotency-Key.
    expect(sentHeaders(fetchMock)['Idempotency-Key']).toBeUndefined()
  })

  it('returns null when nobody has that email', async () => {
    mockFetch(() =>
      jsonResponse(404, { success: false, message: 'No encontramos a nadie con ese correo.' }),
    )

    await expect(lookUpUser('1|abc', 'nadie@example.com')).resolves.toBeNull()
  })

  it('passes other errors on', async () => {
    mockFetch(() => jsonResponse(429, { success: false, message: 'Hiciste demasiadas búsquedas.' }))

    await expect(lookUpUser('1|abc', 'dani@example.com')).rejects.toMatchObject({ status: 429 })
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

describe('adding a player', () => {
  const halcones = { ...teamRex, id: 8, team_name: 'Halcones' }
  const aguilas = { ...teamRex, id: 9, team_name: 'Águilas' }

  it('describes the change for the outbox, keeping their names on the device', () => {
    expect(addPlayer(7, dani, 'Team Rex')).toEqual({
      method: 'POST',
      path: '/teams/members/add',
      body: { team_id: 7, user_id: 4 },
      details: { user: dani },
      label: 'Agregar a Daniela Soto a Team Rex',
    })
    expect(addPlayer(7, { ...dani, first_name: null, last_name: null }).label).toBe(
      'Agregar a dani al equipo',
    )
  })

  it('keeps a plain copy of just the names, which IndexedDB can store', () => {
    const shown = reactive({ ...dani, email: 'dani@example.com' })
    const { details } = addPlayer(7, shown)

    expect(details).toEqual({ user: dani })
    expect(isProxy((details as { user: unknown }).user)).toBe(false)
  })

  it('shows the roster as it will be once queued changes are sent, in order', () => {
    const beto = { id: 2, name: 'beto99', first_name: null, last_name: null }

    expect(rosterWithPendingChanges([anaOnRex, betoOnRex], [], 7)).toEqual([
      { member: anaOnRex, pending: false },
      { member: betoOnRex, pending: false },
    ])

    // Dani is added, Ana dropped; changes to other teams don't count.
    expect(
      rosterWithPendingChanges(
        [anaOnRex, betoOnRex],
        [
          queued(addPlayer(7, dani)),
          queued(dropPlayer(7, anaOnRex)),
          queued(addPlayer(8, anaOnRex.user)),
          queued(dropPlayer(8, betoOnRex)),
        ],
        7,
      ),
    ).toEqual([
      { member: betoOnRex, pending: false },
      { member: daniOnRex, pending: true },
    ])

    // Added then dropped: off. Dropped then added back: on, but pending.
    expect(
      rosterWithPendingChanges(
        [betoOnRex],
        [
          queued(addPlayer(7, dani)),
          queued(dropPlayer(7, daniOnRex)),
          queued(dropPlayer(7, betoOnRex)),
          queued(addPlayer(7, beto)),
        ],
        7,
      ),
    ).toEqual([{ member: betoOnRex, pending: true }])

    // Adding someone already on the team changes nothing.
    expect(rosterWithPendingChanges([betoOnRex], [queued(addPlayer(7, beto))], 7)).toEqual([
      { member: betoOnRex, pending: false },
    ])
  })

  it('ignores queued adds it cannot show', () => {
    const entries = [
      queued({ path: '/teams/members/add', body: { team_id: 7, user_id: 4 } }),
      queued({
        path: '/teams/members/add',
        body: { team_id: 7, user_id: 4 },
        details: { user: { ...dani, id: 5 } },
      }),
      queued({
        path: '/teams/members/add',
        body: { team_id: 7, user_id: 4 },
        details: { user: { ...dani, name: undefined } },
      }),
      queued({
        path: '/teams/members/add',
        body: { team_id: 7, user_id: 4 },
        details: { user: { ...dani, last_name: 3 } },
      }),
      queued({
        path: '/teams/members/add',
        body: { team_id: 7, user_id: 4 },
        details: { user: null },
      }),
      queued({ path: '/teams/members/add', body: { team_id: 7 }, details: { user: dani } }),
      queued({ path: '/teams', body: { team_id: 7, user_id: 4 }, details: { user: dani } }),
    ]

    expect(rosterWithPendingChanges([], entries, 7)).toEqual([])
  })

  it('puts an added player on the saved roster once the API adds them', async () => {
    const saved = await writeCache('team-members:7', [anaOnRex])

    await rememberAddedPlayer(queued(addPlayer(7, dani)))
    // Sent twice (a retry the API replayed): still listed once.
    await rememberAddedPlayer(queued(addPlayer(7, dani)))
    await rememberAddedPlayer(queued(dropPlayer(7, anaOnRex)))

    await expect(readCache('team-members:7')).resolves.toEqual({
      key: 'team-members:7',
      data: [anaOnRex, daniOnRex],
      storedAt: saved.storedAt,
    })
  })

  it('adds the team to the saved teams of a captain who adds themselves', async () => {
    await writeCache('me', ana)
    await writeCache('team:7', teamRex)
    await writeCache('player-teams', [aguilas, halcones])

    // Someone else added to Rex: Ana still doesn't play on it.
    await rememberAddedPlayer(queued(addPlayer(7, dani)))
    await expect(readCache('player-teams')).resolves.toMatchObject({
      data: [aguilas, halcones],
    })

    await rememberAddedPlayer(queued(addPlayer(7, anaOnRex.user)))
    await rememberAddedPlayer(queued(addPlayer(7, anaOnRex.user)))
    await expect(readCache('player-teams')).resolves.toMatchObject({
      data: [aguilas, halcones, teamRex],
    })
  })

  it('leaves the saved teams alone when the team is not saved on the device', async () => {
    await writeCache('me', ana)
    await writeCache('player-teams', [halcones])

    await rememberAddedPlayer(queued(addPlayer(7, anaOnRex.user)))

    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [halcones] })
  })

  it('updates the saved teams after creating, adding and dropping', async () => {
    const sent = { success: true, message: 'Listo.' }
    await writeCache('teams', [])
    await writeCache('team-members:7', [anaOnRex])

    await updateSavedTeams(queued(createTeam(nuevos)), { success: true, data: halconesCreated })
    await updateSavedTeams(queued(addPlayer(7, dani)), sent)
    await updateSavedTeams(queued(dropPlayer(7, anaOnRex)), sent)

    await expect(readCache('teams')).resolves.toMatchObject({ data: [halconesCreated] })
    await expect(readCache('team-members:7')).resolves.toMatchObject({ data: [daniOnRex] })
  })
})

describe('creating a team', () => {
  it('describes the change for the outbox', () => {
    expect(createTeam(nuevos)).toEqual({
      method: 'POST',
      path: '/teams',
      body: { team_name: 'Halcones', sport: 1, foundation_date: '2026-12-05' },
      label: 'Crear el equipo Halcones',
    })
  })

  it('finds the teams queued changes create, oldest first', () => {
    const entries = [
      queued({ ...createTeam(nuevos), id: 'a' }),
      queued({ method: 'PUT', path: '/teams', body: nuevos }),
      queued({ path: '/teams/7', body: nuevos }),
      queued({ path: '/teams', body: { team_name: 'Sin fecha' } }),
      queued({ path: '/teams', body: null }),
      queued({
        ...createTeam({ team_name: 'Águilas', sport: 1, foundation_date: '2020-01-01' }),
        id: 'b',
      }),
    ]

    expect(teamsBeingCreated(entries)).toEqual([
      { key: 'a', team_name: 'Halcones', sport: 1, foundation_date: '2026-12-05' },
      { key: 'b', team_name: 'Águilas', sport: 1, foundation_date: '2020-01-01' },
    ])
  })

  it('adds the new team to the saved teams once the API creates it, and saves its page', async () => {
    const saved = await writeCache('teams', [teamRex])

    await rememberCreatedTeam(queued(createTeam(nuevos)), { success: true, data: halconesCreated })
    // The same answer again (a retry the API replayed): still listed once.
    await rememberCreatedTeam(queued(createTeam(nuevos)), { success: true, data: halconesCreated })

    await expect(readCache('teams')).resolves.toEqual({
      key: 'teams',
      data: [teamRex, halconesCreated],
      storedAt: saved.storedAt,
    })
    await expect(readCache('team:12')).resolves.toMatchObject({ data: halconesCreated })
    await expect(readCache('team-members:12')).resolves.toMatchObject({ data: [] })
  })

  it('leaves the saved teams alone without a team in the answer, or for other changes', async () => {
    await writeCache('teams', [teamRex])

    await rememberCreatedTeam(queued(createTeam(nuevos)), { success: true, message: 'Creado.' })
    await rememberCreatedTeam(queued(createTeam(nuevos)), {
      data: { ...halconesCreated, id: '12' },
    })
    await rememberCreatedTeam(queued(createTeam(nuevos)), 'OK')
    await rememberCreatedTeam(queued(createTeam(nuevos)), null)
    await rememberCreatedTeam(queued({ method: 'PUT', path: '/teams', body: nuevos }), {
      data: halconesCreated,
    })
    await rememberCreatedTeam(queued(addPlayer(7, dani)), { data: halconesCreated })

    await expect(readCache('teams')).resolves.toMatchObject({ data: [teamRex] })
    await expect(readCache('team:12')).resolves.toBeUndefined()
  })
})

describe('changing and deleting a team', () => {
  const otro = { ...teamRex, id: 8, team_name: 'Pumas' }

  it('describes the changes for the outbox', () => {
    expect(updateTeam(7, { ...teamRex, ...nuevos, sport: 2 })).toEqual({
      method: 'PUT',
      path: '/teams/7',
      body: { ...nuevos, sport: 2 },
      label: 'Guardar el equipo Halcones',
    })
    expect(deleteTeam(7, 'Team Rex')).toEqual({
      method: 'DELETE',
      path: '/teams/7',
      label: 'Eliminar el equipo Team Rex',
    })
  })

  it('shows teams as they will be once the queued changes are sent', () => {
    const aguilas = { team_name: 'Águilas', sport: 1, foundation_date: '2020-01-01' }

    expect(teamsWithPendingChanges([teamRex, otro], [])).toEqual([
      { ...teamRex, pending: false },
      { ...otro, pending: false },
    ])
    expect(
      teamsWithPendingChanges(
        [teamRex, otro],
        [queued(updateTeam(7, nuevos)), queued(updateTeam(7, aguilas))],
      ),
    ).toEqual([
      { ...teamRex, ...aguilas, pending: true },
      { ...otro, pending: false },
    ])
    expect(
      teamsWithPendingChanges(
        [teamRex, otro],
        [queued(updateTeam(7, nuevos)), queued(deleteTeam(7, 'Halcones'))],
      ),
    ).toEqual([{ ...otro, pending: false }])
  })

  it('ignores teams it does not have, changes it cannot read and other changes', () => {
    const others = [
      queued(updateTeam(99, nuevos)),
      queued(deleteTeam(99, 'Otro')),
      queued({ ...updateTeam(7, nuevos), body: { team_name: 'Sin fecha' } }),
      queued({ ...updateTeam(7, nuevos), method: 'POST' }),
      queued(createTeam(nuevos)),
      queued(dropPlayer(7, anaOnRex)),
    ]

    expect(teamsWithPendingChanges([teamRex], others)).toEqual([{ ...teamRex, pending: false }])
  })

  it('gives a changed team its new fields everywhere it is saved', async () => {
    await writeCache('teams', [teamRex, otro])
    await writeCache('player-teams', [otro, teamRex])
    await writeCache('team:7', teamRex)

    await updateSavedTeams(queued(updateTeam(7, nuevos)), { success: true })

    const changed = { ...teamRex, ...nuevos }
    await expect(readCache('teams')).resolves.toMatchObject({ data: [changed, otro] })
    // This list goes by name: Halcones comes before Pumas.
    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [changed, otro] })
    await expect(readCache('team:7')).resolves.toMatchObject({ data: changed })
  })

  it('takes a deleted team off everywhere, and forgets its players', async () => {
    await writeCache('teams', [teamRex, otro])
    await writeCache('player-teams', [teamRex])
    await writeCache('team:7', teamRex)
    await writeCache('team-members:7', [anaOnRex])

    await updateSavedTeams(queued(deleteTeam(7, 'Team Rex')), { success: true })
    // A change to it sent afterwards doesn't bring it back.
    await updateSavedTeams(queued(updateTeam(7, nuevos)), { success: true })

    await expect(readCache('teams')).resolves.toMatchObject({ data: [otro] })
    await expect(readCache('player-teams')).resolves.toMatchObject({ data: [] })
    await expect(readCache('team:7')).resolves.toMatchObject({ data: null })
    await expect(readCache('team-members:7')).resolves.toMatchObject({ data: [] })
  })
})

/** Beto's profile as he fills it in: B+, Masculino, Mexico, Jalisco. */
const betoProfile: ProfileFields = {
  first_name: 'Beto',
  last_name: 'Ruiz',
  birth_date: '1995-05-20',
  phone: '3312345678',
  bloodtype: 3,
  gender: 1,
  country: 52,
  state: 14,
}

describe('saving the profile', () => {
  it('describes the change for the outbox, as a plain copy', () => {
    const change = saveProfile(reactive({ ...betoProfile }))

    expect(change).toEqual({
      method: 'POST',
      path: '/user/profile',
      body: betoProfile,
      label: 'Guardar tu perfil',
    })
    // IndexedDB can't store a reactive proxy.
    expect(isProxy(change.body)).toBe(false)
  })

  it('finds the profile last saved on the device while it waits to be sent', () => {
    const later = { ...betoProfile, first_name: 'Roberto' }

    expect(profileBeingSaved([])).toBeNull()
    expect(
      profileBeingSaved([
        queued(saveProfile(betoProfile)),
        queued(createTeam(nuevos)),
        queued(saveProfile(later)),
        queued({ method: 'PUT', path: '/user/profile', body: betoProfile }),
      ]),
    ).toEqual(later)
  })

  it.each([
    ['without a body', null],
    ['with a code as text', { ...betoProfile, state: '14' }],
    ['without a phone', { ...betoProfile, phone: undefined }],
  ])('ignores a queued profile %s', (_case, body) => {
    expect(profileBeingSaved([queued({ path: '/user/profile', body })])).toBeNull()
  })

  it('keeps the user as the API answers once it saves the profile', async () => {
    const saved = await writeCache('me', { ...ana, profile: null })
    const answer = { ...ana, profile: { ...betoProfile, first_name: 'Ana', last_name: 'López' } }

    await rememberSavedProfile(queued(saveProfile(betoProfile)), {
      success: true,
      message: 'Perfil actualizado correctamente.',
      data: answer,
    })

    await expect(readCache('me')).resolves.toEqual({
      key: 'me',
      data: answer,
      storedAt: saved.storedAt,
    })
  })

  it('leaves the saved user alone without a user in the answer, or for other changes', async () => {
    const before = { ...ana, profile: null }
    await writeCache('me', before)

    await rememberSavedProfile(queued(saveProfile(betoProfile)), {
      success: true,
      message: 'Perfil actualizado correctamente.',
    })
    await rememberSavedProfile(queued(saveProfile(betoProfile)), { data: { ...ana, id: '1' } })
    await rememberSavedProfile(queued(saveProfile(betoProfile)), {
      data: { ...ana, profile: null },
    })
    await rememberSavedProfile(queued(saveProfile(betoProfile)), null)
    await rememberSavedProfile(queued(createTeam(nuevos)), { data: ana })

    await expect(readCache('me')).resolves.toMatchObject({ data: before })
  })
})

describe('updating saved data', () => {
  it('keeps both the saved profile and the saved teams up to date', async () => {
    await writeCache('me', { ...ana, profile: null })
    await writeCache('teams', [teamRex])

    await updateSavedData(queued(saveProfile(betoProfile)), { data: ana })
    await updateSavedData(queued(createTeam(nuevos)), { data: halconesCreated })

    await expect(readCache('me')).resolves.toMatchObject({ data: ana })
    await expect(readCache('teams')).resolves.toMatchObject({ data: [teamRex, halconesCreated] })
  })
})
