import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { updateFixture } from '@/api/fixtures'
import { saveMatchStats } from '@/api/playerStats'
import { SOCCER } from '@/api/sports'
import type { MySuspension } from '@/api/suspensions'
import type { TeamFixture } from '@/api/teamFixtures'
import { createTeam, leaveTeam } from '@/api/teams'
import {
  clockAt,
  failingFetch,
  jsonResponse,
  mockFetch,
  sentHeaders,
  settle,
} from '@/__tests__/helpers'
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
    expect(fetchMock).toHaveBeenCalledTimes(7)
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
    expect(teams.text()).toContain('Rama varonil')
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
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(7))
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
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(7))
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

  it('tells of a move until the match’s day passes at its field, wherever this phone is', async () => {
    const inLeague = (id: number, timezone?: string) =>
      moved(id, {
        match_date: '2027-01-17',
        moved_at: '2027-01-10T15:00:00.000000Z',
        moved_from: { ...was, match_date: '2027-01-16' },
        tournament: {
          id,
          league_id: 3,
          tournament_name: `Copa ${id}`,
          sport: 1,
          ...(timezone ? { timezone } : {}),
        },
      })

    // Half past midnight in the centre, on the 18th: the 17th only further west.
    clockAt('2027-01-18T06:30:00Z')
    // A copy the device saved the day before: the API leaves these out by now.
    tells([
      inLeague(21, 'America/Cancun'),
      inLeague(22, 'America/Mexico_City'),
      inLeague(23, 'America/Tijuana'),
      inLeague(24),
    ])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(true))
    expect(lines(wrapper).map((notice) => notice.at(-2))).toEqual(['Jornada 1 · Copa 23'])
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

describe('HomeView, the notice of a suspension', () => {
  /** A match to miss with Team Rex in Apertura 2027, for a red card in match 21. */
  const suspension = (fields: Partial<MySuspension> = {}): MySuspension => ({
    tournament: { id: 11, league_id: 3, tournament_name: 'Apertura 2027' },
    team: { id: 7, team_name: 'Team Rex' },
    matches: 1,
    reasons: ['sent_off'],
    fixture_id: 21,
    ...fields,
  })
  const withHalcones = suspension({
    team: { id: 8, team_name: 'Halcones' },
    matches: 2,
    reasons: ['sent_off', 'yellow_cards'],
  })
  // Far from today, so the test doesn't depend on when it runs.
  const was = { match_date: '2099-01-16', match_time: '18:30', field_name: 'Cancha 2' }
  const moved: TeamFixture = {
    ...rexHalcones,
    ...was,
    match_date: '2099-01-17',
    moved_at: '2098-12-21T15:00:00.000000Z',
    moved_from: was,
    tournament: { id: 11, league_id: 3, tournament_name: 'Apertura 2027', sport: 1 },
  }
  const tells = (suspensions: MySuspension[], fixtures: TeamFixture[] = []) =>
    fakeApi({
      '/user/suspensions': () => ok(suspensions),
      '/user/moved-fixtures': () => ok(fixtures),
    })
  const notices = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="notices-title"]')
  const lines = (wrapper: VueWrapper) =>
    notices(wrapper)
      .findAll('li')
      .map((notice) => notice.findAll(':scope > *').map((line) => line.text()))

  it('tells a player of the match they have to miss', async () => {
    tells([suspension()])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(true))
    expect(notices(wrapper).get('h2').text()).toBe('Avisos')
    expect(notices(wrapper).text()).toContain('Tienes una suspensión por tus tarjetas.')
    expect(lines(wrapper)).toEqual([
      [
        'Team Rex',
        'Suspensión: 1 partido · expulsión',
        'Te pierdes el próximo partido del equipo en el torneo.',
        'Apertura 2027',
        'Entendido',
      ],
    ])
    expect(notices(wrapper).get('a').attributes('href')).toBe('/leagues/3/tournaments/11/stats')
    expect(notices(wrapper).get('button').attributes('aria-label')).toBe(
      'Entendido: suspensión con Team Rex en Apertura 2027',
    )
    // The first thing on the screen after the greeting.
    expect(wrapper.findAll('section.card')[0]?.get('h2').text()).toBe('Avisos')
    // Nothing about matches that changed: there are none.
    expect(notices(wrapper).text()).not.toContain('cambi')
  })

  it('tells of each team’s, and of more than one match', async () => {
    tells([withHalcones, suspension()])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(2))
    expect(notices(wrapper).text()).toContain('Tienes suspensiones por tus tarjetas.')
    expect(lines(wrapper)[0]).toEqual([
      'Halcones',
      'Suspensión: 2 partidos · expulsión y acumulación de amarillas',
      'Te pierdes los próximos 2 partidos del equipo en el torneo.',
      'Apertura 2027',
      'Entendido',
    ])
  })

  it('comes before the matches that changed, in the same card', async () => {
    tells([suspension()], [moved])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(2))
    expect(wrapper.findAll('[aria-labelledby="notices-title"]')).toHaveLength(1)
    expect(notices(wrapper).findAll('h2')).toHaveLength(1)
    expect(lines(wrapper).map((notice) => notice[1])).toEqual([
      'Suspensión: 1 partido · expulsión',
      'Cambió de día',
    ])
    expect(notices(wrapper).text()).toContain('Tienes una suspensión por tus tarjetas.')
    expect(notices(wrapper).text()).toContain('Un partido de tus equipos cambió.')

    // Each is seen on its own.
    await notices(wrapper)
      .get('[aria-label="Entendido: suspensión con Team Rex en Apertura 2027"]')
      .trigger('click')
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(lines(wrapper)[0]).toContain('Cambió de día')
    expect(notices(wrapper).text()).not.toContain('suspensión')
  })

  it('stops once the player says they saw it, on this device', async () => {
    tells([suspension(), withHalcones])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(2))

    await notices(first.wrapper)
      .get('[aria-label="Entendido: suspensión con Team Rex en Apertura 2027"]')
      .trigger('click')

    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(1))
    expect(lines(first.wrapper)[0]?.[0]).toBe('Halcones')
    await expect(readCache('seen-suspensions')).resolves.toMatchObject({ data: ['11:7:21'] })
    first.wrapper.unmount()

    // Still seen the next time the app is opened.
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    await notices(wrapper).get('button').trigger('click')
    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(false))
  })

  it('is not told again while its matches go down, and is for another suspension', async () => {
    tells([suspension({ matches: 2, reasons: ['sent_off', 'yellow_cards'] })])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(1))
    await notices(first.wrapper).get('button').trigger('click')
    await vi.waitFor(() => expect(notices(first.wrapper).exists()).toBe(false))
    first.wrapper.unmount()

    // One of the two was missed.
    tells([suspension({ reasons: ['yellow_cards'] })])
    const second = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(second.wrapper.text()).toContain('Actualizado:'))
    await settle()
    expect(notices(second.wrapper).exists()).toBe(false)
    second.wrapper.unmount()

    // Sent off again, in another match.
    tells([suspension({ fixture_id: 25 })])
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
  })

  it('goes away once the suspension is over', async () => {
    await writeCache('my-suspensions', [suspension()])
    tells([])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(false))
    await expect(readCache('my-suspensions')).resolves.toMatchObject({ data: [] })
  })

  it('shows the saved one without signal', async () => {
    await writeCache('my-suspensions', [suspension()])
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(lines(wrapper)[0]).toContain('Suspensión: 1 partido · expulsión')
  })

  it('has no card for a player with none, as in the sports without cards', async () => {
    const fetchMock = tells([])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    await settle()
    expect(notices(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('uspensi')
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/user/suspensions')),
    ).toHaveLength(1)
  })

  it('asks again once the cards the user noted are sent', async () => {
    const fetchMock = failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await enqueue(
      saveMatchStats(
        { ...rexHalcones, home_score: 3, away_score: 1 },
        [{ team_id: 7, user_id: ana.id, scores: 0, yellow_cards: 0, red_card: true }],
        SOCCER,
      ),
    )
    await vi.waitFor(() => expect(pendingCount.value).toBe(1))
    expect(fetchMock).toHaveBeenCalled()

    tells([suspension()])
    await flush()

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
  })
})

describe('HomeView, the notice of a suspended player to their captain', () => {
  const beto = { id: 2, name: 'beto99', first_name: 'Beto', last_name: 'Ruiz' }
  const carla = { id: 3, name: 'carla7', first_name: null, last_name: null }
  /** Beto, of Team Rex, which the user captains: a red card in match 21 of Apertura 2027. */
  const ofBeto = (fields: Partial<MySuspension> = {}): MySuspension => ({
    tournament: { id: 11, league_id: 3, tournament_name: 'Apertura 2027' },
    team: { id: 7, team_name: 'Team Rex' },
    player: beto,
    matches: 1,
    reasons: ['sent_off'],
    fixture_id: 21,
    own: false,
    ...fields,
  })
  const ofCarla = ofBeto({ player: carla, matches: 2, reasons: ['sent_off', 'yellow_cards'] })
  /** The captain plays too, and was sent off in the same match. */
  const own = ofBeto({ player: { ...ana, first_name: null, last_name: null }, own: true })
  const tells = (suspensions: MySuspension[]) =>
    fakeApi({ '/user/suspensions': () => ok(suspensions) })
  const notices = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="notices-title"]')
  const lines = (wrapper: VueWrapper) =>
    notices(wrapper)
      .findAll('li')
      .map((notice) => notice.findAll(':scope > *').map((line) => line.text()))

  it('tells a captain of a player who misses the team’s next match', async () => {
    tells([ofBeto()])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(notices(wrapper).exists()).toBe(true))
    expect(notices(wrapper).get('h2').text()).toBe('Avisos')
    expect(notices(wrapper).text()).toContain('Hay una suspensión en los equipos que capitaneas.')
    expect(lines(wrapper)).toEqual([
      [
        'Beto Ruiz',
        'Suspensión: 1 partido · expulsión',
        'Se pierde el próximo partido de Team Rex en el torneo.',
        'Apertura 2027',
        'Entendido',
      ],
    ])
    expect(notices(wrapper).get('a').attributes('href')).toBe('/leagues/3/tournaments/11/stats')
    expect(notices(wrapper).get('button').attributes('aria-label')).toBe(
      'Entendido: suspensión de Beto Ruiz con Team Rex en Apertura 2027',
    )
    // Nothing that reads as the captain's own.
    expect(notices(wrapper).text()).not.toContain('Tienes')
    expect(notices(wrapper).text()).not.toContain('Te pierdes')
  })

  it('tells of each player, after the captain’s own', async () => {
    tells([ofBeto(), own, ofCarla])
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(3))
    expect(notices(wrapper).findAll('h2')).toHaveLength(1)
    expect(
      notices(wrapper)
        .findAll('p.muted')
        .map((line) => line.text()),
    ).toEqual([
      'Tienes una suspensión por tus tarjetas.',
      'Hay suspensiones en los equipos que capitaneas.',
    ])
    expect(lines(wrapper).map((notice) => notice.slice(0, 3))).toEqual([
      [
        'Team Rex',
        'Suspensión: 1 partido · expulsión',
        'Te pierdes el próximo partido del equipo en el torneo.',
      ],
      [
        'Beto Ruiz',
        'Suspensión: 1 partido · expulsión',
        'Se pierde el próximo partido de Team Rex en el torneo.',
      ],
      [
        'carla7',
        'Suspensión: 2 partidos · expulsión y acumulación de amarillas',
        'Se pierde los próximos 2 partidos de Team Rex en el torneo.',
      ],
    ])
  })

  it('puts each away on its own, on this device', async () => {
    tells([own, ofBeto(), ofCarla])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(3))

    await notices(first.wrapper)
      .get('[aria-label="Entendido: suspensión de Beto Ruiz con Team Rex en Apertura 2027"]')
      .trigger('click')

    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(2))
    expect(lines(first.wrapper).map((notice) => notice[0])).toEqual(['Team Rex', 'carla7'])
    expect(notices(first.wrapper).text()).toContain(
      'Hay una suspensión en los equipos que capitaneas.',
    )
    await expect(readCache('seen-suspensions')).resolves.toMatchObject({ data: ['11:7:21:2'] })
    first.wrapper.unmount()

    // Still seen the next time the app is opened; the captain's own isn't.
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(2))
    await notices(wrapper)
      .get('[aria-label="Entendido: suspensión de carla7 con Team Rex en Apertura 2027"]')
      .trigger('click')
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(notices(wrapper).text()).not.toContain('capitaneas')
    expect(lines(wrapper)[0]?.[0]).toBe('Team Rex')
  })

  it('tells again when the same player is suspended for another match’s cards', async () => {
    tells([ofBeto()])
    const first = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(first.wrapper)).toHaveLength(1))
    await notices(first.wrapper).get('button').trigger('click')
    await vi.waitFor(() => expect(notices(first.wrapper).exists()).toBe(false))
    first.wrapper.unmount()

    tells([ofBeto({ fixture_id: 25 })])
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
  })

  it('shows the saved ones without signal, and drops the ones that are over', async () => {
    await writeCache('my-suspensions', [ofBeto(), ofCarla])
    failingFetch()
    const offline = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(offline.wrapper)).toHaveLength(2))
    offline.wrapper.unmount()

    // Beto missed his match.
    tells([ofCarla])
    const { wrapper } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(lines(wrapper)[0]?.[0]).toBe('carla7')
  })

  it('reads a copy saved when only the user’s own were told as their own', async () => {
    const saved = { ...own }
    delete saved.player
    delete saved.own
    await writeCache('my-suspensions', [saved])
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(lines(wrapper)).toHaveLength(1))
    expect(lines(wrapper)[0]?.slice(0, 3)).toEqual([
      'Team Rex',
      'Suspensión: 1 partido · expulsión',
      'Te pierdes el próximo partido del equipo en el torneo.',
    ])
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
