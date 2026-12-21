import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { updateFixture } from '@/api/fixtures'
import type { TeamFixture } from '@/api/teamFixtures'
import { createTeam, leaveTeam } from '@/api/teams'
import { failingFetch, jsonResponse, mockFetch, sentHeaders, settle } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import { enqueue, flush, pendingCount } from '@/lib/outbox'

const halcones = { ...teamRex, id: 8, team_name: 'Halcones', foundation_date: '2024-02-01' }

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
  }

  return found
}

function link(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('a').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No link "${text}" in: ${wrapper.text()}`)
  }

  return found
}

function card(wrapper: VueWrapper, title: string) {
  const found = wrapper
    .findAll('section.card')
    .find((candidate) => candidate.get('h2').text() === title)

  if (!found) {
    throw new Error(`No card "${title}" in: ${wrapper.text()}`)
  }

  return found
}

describe('HomeView', () => {
  it('greets the signed-in user', async () => {
    const fetchMock = fakeApi()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana'))
    expect(wrapper.text()).toContain('ana@example.com')
    expect(wrapper.text()).toContain('Ana López')
    expect(wrapper.text()).not.toContain('Completa tu perfil')
    expect(link(wrapper, 'Editar perfil').attributes('href')).toBe('/profile')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    expect(fetchMock).toHaveBeenCalledTimes(5)
    fetchMock.mock.calls.forEach((_call, index) =>
      expect(sentHeaders(fetchMock, index).Authorization).toBe('Bearer 1|abc'),
    )
  })

  it('lists the teams the user captains and the leagues', async () => {
    fakeApi({
      '/teams': () => ok([teamRex]),
      '/leagues': () => ok([ligaNorte]),
    })
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))
    const teams = card(wrapper, 'Equipos que capitaneas')
    expect(teams.text()).toContain('Fútbol soccer')
    expect(teams.text()).toContain('Fundado el 19 de agosto de 2023')
    expect(teams.get('a').attributes('href')).toBe('/teams/7')

    const leagues = card(wrapper, 'Ligas')
    expect(leagues.text()).toContain('Liga Norte')
    expect(leagues.text()).toContain('Av. Siempre Viva 742, Monterrey')
    expect(leagues.get('a').attributes('href')).toBe('/leagues/3')
  })

  it('opens a team from the list', async () => {
    fakeApi({ '/teams': () => ok([teamRex]), '/teams/7': () => ok(teamRex) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))

    await card(wrapper, 'Equipos que capitaneas').get('a').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/7'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
  })

  it('opens a league from the list', async () => {
    fakeApi({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Liga Norte'))

    await card(wrapper, 'Ligas').get('a').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/leagues/3'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Norte'))
  })

  it('says when there is nothing to list yet', async () => {
    fakeApi()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Todavía no capitaneas ningún equipo.'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Todavía no juegas en ningún equipo.'))
    expect(wrapper.text()).toContain('Todavía no hay ligas registradas.')
  })

  it('lists the teams the user plays on, each opening its page', async () => {
    fakeApi({ '/user/teams': () => ok([halcones, teamRex]) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Halcones'))
    const playing = card(wrapper, 'Equipos en los que juegas')
    expect(playing.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/teams/8',
      '/teams/7',
    ])
    expect(playing.text()).toContain('Fundado el 1 de febrero de 2024')
    expect(card(wrapper, 'Equipos que capitaneas').text()).toContain(
      'Todavía no capitaneas ningún equipo.',
    )

    await playing.get('a').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/teams/8'))
  })

  it('hides a team the user is leaving, and forgets it once the API accepts it', async () => {
    fakeApi({ '/user/teams': () => ok([teamRex, halcones]) })
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))

    // Ana left Rex without signal, from its page.
    failingFetch()
    await enqueue(leaveTeam(7, ana.id, 'Team Rex'))

    await vi.waitFor(() =>
      expect(card(wrapper, 'Equipos en los que juegas').text()).not.toContain('Team Rex'),
    )
    expect(card(wrapper, 'Equipos en los que juegas').text()).toContain('Halcones')

    fakeApi()
    await flush()

    expect(pendingCount.value).toBe(0)
    expect(card(wrapper, 'Equipos en los que juegas').text()).not.toContain('Team Rex')
    expect((await readCache('player-teams'))?.data).toEqual([halcones])
  })

  it('says so when the user is leaving their only team', async () => {
    fakeApi({ '/user/teams': () => ok([teamRex]) })
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))
    failingFetch()

    await enqueue(leaveTeam(7, ana.id, 'Team Rex'))

    await vi.waitFor(() =>
      expect(card(wrapper, 'Equipos en los que juegas').text()).toContain(
        'Todavía no juegas en ningún equipo.',
      ),
    )
  })

  it('lists teams waiting to be created, even before the saved teams load', async () => {
    const fetchMock = failingFetch()
    await enqueue(createTeam({ team_name: 'Halcones', sport: 1, foundation_date: '2024-02-01' }))
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    const teams = card(wrapper, 'Equipos que capitaneas')
    await vi.waitFor(() => expect(teams.text()).toContain('Halcones'))
    // Every list tried to load and failed: nothing is saved to show instead.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    await settle()
    expect(teams.text()).toContain('Por enviar')
    expect(teams.text()).not.toContain('Todavía no capitaneas')
    expect(teams.findAll('a').map((link) => link.text())).toEqual(['Crear equipo'])
  })

  it('says it is loading the first time, while nothing is saved yet', async () => {
    const teams = deferred<Response>()
    fakeApi({ '/teams': () => teams.promise })
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Cargando tus equipos…'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Todavía no hay ligas registradas.'))

    teams.resolve(ok([teamRex]))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))
    expect(wrapper.text()).not.toContain('Cargando')
  })

  it('invites the user to complete their profile', async () => {
    fakeApi({ '/user': () => ok({ ...ana, profile: null }) })
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Completa tu perfil'))
    expect(card(wrapper, 'Completa tu perfil').get('a').attributes('href')).toBe('/profile')
    expect(card(wrapper, 'Completa tu perfil').get('a').text()).toBe('Completar perfil')
    expect(wrapper.text()).not.toContain('Editar perfil')
    expect(wrapper.get('h1').text()).toBe('Hola, Ana')
    expect(wrapper.text()).toContain('ana@example.com')
  })

  it('asks for nothing before it knows who is signed in', async () => {
    const fetchMock = failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    await settle()

    expect(wrapper.text()).not.toContain('Completa tu perfil')
    expect(wrapper.text()).not.toContain('Editar perfil')
  })

  it('keeps showing the saved information without signal', async () => {
    await writeCache('me', ana)
    await writeCache('teams', [teamRex])
    await writeCache('leagues', [ligaNorte])
    await writeCache('player-teams', [halcones])
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('.freshness').text()).toContain('Mostrando la información guardada del'),
    )
    expect(wrapper.get('.freshness').text()).toContain('No se pudo conectar con Montana.')
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Hola, Ana')
      expect(card(wrapper, 'Equipos que capitaneas').text()).toContain('Team Rex')
      expect(card(wrapper, 'Equipos en los que juegas').text()).toContain('Halcones')
      expect(card(wrapper, 'Ligas').text()).toContain('Liga Norte')
    })
    expect(wrapper.findAll('.card [role="alert"]')).toHaveLength(0)
  })

  it('explains the problem when nothing is saved and loading fails', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.findAll('.card [role="alert"]')).toHaveLength(3))
    for (const alert of wrapper.findAll('.card [role="alert"]')) {
      expect(alert.text()).toContain('No se pudo conectar con Montana.')
    }
    expect(wrapper.get('.freshness').text()).not.toContain('guardada')
  })

  it('refreshes everything on request', async () => {
    let name = 'Ana'
    let teams = [teamRex]
    fakeApi({
      '/user': () => ok({ ...ana, name }),
      '/teams': () => ok(teams),
    })
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))

    name = 'Ana María'
    teams = [teamRex, { ...teamRex, id: 8, team_name: 'Halcones' }]
    await button(wrapper, 'Actualizar').trigger('click')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Hola, Ana María'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Halcones'))
  })

  it('ends the session and asks to sign in again when the API rejects the token', async () => {
    mockFetch(() => jsonResponse(401, { message: 'Unauthenticated.' }))
    const { wrapper, router, auth } = await mountApp('/', { token: '1|revoked' })

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Tu sesión terminó.'))
  })

  it('signs out and revokes the token', async () => {
    const fetchMock = fakeApi()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })

    await button(wrapper, 'Cerrar sesión').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    await vi.waitFor(() => {
      const logoutCall = fetchMock.mock.calls.findIndex(([url]) => String(url).endsWith('/logout'))
      expect(logoutCall).toBeGreaterThanOrEqual(0)
      expect(sentHeaders(fetchMock, logoutCall).Authorization).toBe('Bearer 1|abc')
    })
  })

  it('warns before signing out with changes still to send', async () => {
    fakeApi()
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    pendingCount.value = 1

    await button(wrapper, 'Cerrar sesión').trigger('click')
    expect(wrapper.text()).toContain('Tienes 1 cambio sin enviar.')

    await button(wrapper, 'Seguir conectado').trigger('click')
    expect(wrapper.text()).not.toContain('sin enviar')
    expect(router.currentRoute.value.name).toBe('home')

    pendingCount.value = 3
    await button(wrapper, 'Cerrar sesión').trigger('click')
    expect(wrapper.text()).toContain('Tienes 3 cambios sin enviar.')

    await button(wrapper, 'Cerrar sesión de todos modos').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
  })
})

describe('HomeView, notices', () => {
  // Days far from today, so the tests don't depend on when they run.
  const was = { match_date: '2099-01-16', match_time: '18:30', field_name: 'Cancha 2' }
  const moved = (id: number, fields: Partial<TeamFixture> = {}): TeamFixture => ({
    ...rexHalcones,
    ...was,
    id,
    match_date: '2099-01-17',
    moved_at: '2098-12-21T15:00:00.000000Z',
    moved_from: was,
    tournament: { id: 11, league_id: 3, tournament_name: 'Apertura 2027', sport: 1 },
    ...fields,
  })
  const tells = (fixtures: TeamFixture[]) => fakeApi({ '/user/moved-fixtures': () => ok(fixtures) })
  const notices = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="notices-title"]')
  const lines = (wrapper: VueWrapper) =>
    notices(wrapper)
      .findAll('li')
      .map((notice) => notice.findAll(':scope > *').map((line) => line.text()))

  it('tells the user of a match of their teams that moved', async () => {
    tells([moved(21)])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(true))
    expect(notices(wrapper).get('h2').text()).toBe('Avisos')
    expect(notices(wrapper).text()).toContain('Un partido de tus equipos cambió.')
    expect(lines(wrapper)).toEqual([
      [
        'Team Rex vs. Halcones',
        'Cambió de día',
        'Ahora: sábado, 17 de enero · 18:30 · Cancha 2',
        'Antes: viernes, 16 de enero · 18:30 · Cancha 2',
        'Jornada 1 · Apertura 2027',
        'Entendido',
      ],
    ])
    expect(notices(wrapper).get('a').attributes('href')).toBe('/leagues/3/tournaments/11/fixtures')
    // The first thing on the screen after the greeting.
    expect(wrapper.findAll('section.card')[0]?.get('h2').text()).toBe('Avisos')
  })

  it('tells the user of a match of their teams that was postponed', async () => {
    const postponed = moved(21, {
      // Its day passed: it is still to be played.
      match_date: '2020-01-18',
      moved_at: null,
      moved_from: null,
      postponed_at: '2020-01-17T15:00:00.000000Z',
    })
    tells([postponed])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(true))
    expect(lines(wrapper)).toEqual([
      [
        'Team Rex vs. Halcones',
        'Pospuesto',
        'Ahora: Por reprogramar',
        'Antes: sábado, 18 de enero · 18:30 · Cancha 2',
        'Jornada 1 · Apertura 2027',
        'Entendido',
      ],
    ])
  })

  it('has no card when there is nothing to tell', async () => {
    tells([moved(21, { home_score: 2, away_score: 1 }), moved(22, { match_date: '2020-01-17' })])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    await settle()
    expect(notices(wrapper).exists()).toBe(false)
  })

  it('stops telling of a move once the user says they saw it, on this device', async () => {
    tells([moved(21), moved(22, { match_time: '20:00' })])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(2))
    expect(notices(first.wrapper).text()).toContain('Partidos de tus equipos que cambiaron.')

    await notices(first.wrapper)
      .get('[aria-label="Entendido: Team Rex vs. Halcones"]')
      .trigger('click')

    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(1))
    expect(lines(first.wrapper)[0]).toContain('Cambió de día y hora')
    first.wrapper.unmount()

    // Still seen the next time the app is opened.
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    await notices(wrapper).get('button').trigger('click')
    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(false))
  })

  it('tells of it again when the match moves again', async () => {
    tells([moved(21)])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(1))
    await notices(first.wrapper).get('button').trigger('click')
    await vi.waitFor(() => expect(notices(first.wrapper).exists()).toBe(false))
    first.wrapper.unmount()

    tells([moved(21, { match_date: '2099-01-18', moved_at: '2098-12-22T09:00:00.000000Z' })])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(lines(wrapper)[0]).toContain('Ahora: domingo, 18 de enero · 18:30 · Cancha 2')
  })

  it('shows the saved notices without signal', async () => {
    await writeCache('moved-fixtures', [moved(21)])
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
  })

  it('asks again once the user’s own changes to matches are sent', async () => {
    const fetchMock = failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await enqueue(
      updateFixture(rexHalcones, { match_date: '2099-01-17', match_time: null, field_name: null }),
    )
    await vi.waitFor(() => expect(pendingCount.value).toBe(1))
    expect(fetchMock).toHaveBeenCalled()

    tells([moved(21)])
    await flush()

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
  })
})

describe('App', () => {
  it('only leaves screens that need a session when it ends', async () => {
    const { router, auth } = await mountApp('/login')
    const navigate = vi.spyOn(router, 'replace')

    auth.token = '1|abc'
    await nextTick()
    auth.token = null
    await nextTick()

    expect(navigate).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('login')
  })
})
