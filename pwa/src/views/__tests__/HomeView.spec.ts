import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { ana, fakeApi, ligaNorte, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, mockFetch, sentHeaders } from '@/__tests__/helpers'
import { writeCache } from '@/lib/cache'
import { pendingCount } from '@/lib/outbox'

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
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
    expect(wrapper.text()).not.toContain('Aún no completas tu perfil.')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    expect(fetchMock).toHaveBeenCalledTimes(3)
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
    expect(teams.text()).toContain('Fundado el 19 de agosto de 2023')
    expect(teams.get('a').attributes('href')).toBe('/equipos/7')

    const leagues = card(wrapper, 'Ligas')
    expect(leagues.text()).toContain('Liga Norte')
    expect(leagues.text()).toContain('Av. Siempre Viva 742, Monterrey')
    expect(leagues.get('a').attributes('href')).toBe('/ligas/3')
  })

  it('opens a team from the list', async () => {
    fakeApi({ '/teams': () => ok([teamRex]), '/teams/7': () => ok(teamRex) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Team Rex'))

    await card(wrapper, 'Equipos que capitaneas').get('a').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/equipos/7'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
  })

  it('opens a league from the list', async () => {
    fakeApi({ '/leagues': () => ok([ligaNorte]) })
    const { wrapper, router } = await mountApp('/', { token: '1|abc' })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Liga Norte'))

    await card(wrapper, 'Ligas').get('a').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/ligas/3'))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Liga Norte'))
  })

  it('says when there is nothing to list yet', async () => {
    fakeApi()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('Todavía no capitaneas ningún equipo.'))
    expect(wrapper.text()).toContain('Todavía no hay ligas registradas.')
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

    await vi.waitFor(() => expect(wrapper.text()).toContain('Aún no completas tu perfil.'))
    expect(wrapper.get('h1').text()).toBe('Hola, Ana')
    expect(wrapper.text()).toContain('ana@example.com')
  })

  it('keeps showing the saved information without signal', async () => {
    await writeCache('me', ana)
    await writeCache('teams', [teamRex])
    await writeCache('leagues', [ligaNorte])
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('.freshness').text()).toContain('Mostrando la información guardada del'),
    )
    expect(wrapper.get('.freshness').text()).toContain('No se pudo conectar con Montana.')
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Hola, Ana')
      expect(card(wrapper, 'Equipos que capitaneas').text()).toContain('Team Rex')
      expect(card(wrapper, 'Ligas').text()).toContain('Liga Norte')
    })
    expect(wrapper.findAll('.card [role="alert"]')).toHaveLength(0)
  })

  it('explains the problem when nothing is saved and loading fails', async () => {
    failingFetch()
    const { wrapper } = await mountApp('/', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.findAll('.card [role="alert"]')).toHaveLength(2))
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
