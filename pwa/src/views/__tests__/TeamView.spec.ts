import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, sentHeaders } from '@/__tests__/helpers'
import { writeCache } from '@/lib/cache'

const halcones = { ...teamRex, id: 8, team_name: 'Halcones', foundation_date: '2024-02-01' }

function players(wrapper: VueWrapper) {
  return wrapper.findAll('.card .list li').map((item) => item.text())
}

describe('TeamView', () => {
  it('shows the team and its players by name, in alphabetical order', async () => {
    const fetchMock = fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () =>
        members([
          anaOnRex,
          betoOnRex,
          {
            ...anaOnRex,
            id: 23,
            user: { id: 3, name: 'carla', first_name: 'Álvaro', last_name: '' },
          },
        ]),
    })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(3))
    expect(wrapper.get('h1').text()).toBe('Team Rex')
    expect(wrapper.text()).toContain('Fundado el 19 de agosto de 2023')
    expect(wrapper.text()).toContain('3 jugadores')
    // A full name from the profile when there is one, otherwise the account name.
    expect(players(wrapper)).toEqual(['Álvaro', 'Ana López', 'beto99'])
    fetchMock.mock.calls.forEach((_call, index) =>
      expect(sentHeaders(fetchMock, index).Authorization).toBe('Bearer 1|abc'),
    )
  })

  it('counts a single player in the singular', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex), '/teams/7/members': () => members([anaOnRex]) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('1 jugador'))
    expect(wrapper.text()).not.toContain('1 jugadores')
  })

  it('says when the team has no players yet', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este equipo todavía no tiene jugadores.'),
    )
  })

  it('says the team was not found', async () => {
    fakeApi({
      '/teams/7/members': () =>
        jsonResponse(404, { success: false, message: 'No se encontró el equipo.' }),
    })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este equipo.'))
    expect(wrapper.find('h1').exists()).toBe(false)
  })

  it('explains why someone off the team cannot see its players', async () => {
    const message = 'Solo el capitán y los jugadores del equipo pueden ver a sus integrantes.'
    fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => jsonResponse(403, { success: false, message }),
    })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.get('.card [role="alert"]').text()).toBe(message))
    expect(wrapper.get('h1').text()).toBe('Team Rex')
  })

  it('keeps showing the saved team without signal', async () => {
    await writeCache('team:7', teamRex)
    await writeCache('team-members:7', [anaOnRex])
    failingFetch()
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.get('.freshness').text()).toContain('Mostrando la información guardada del'),
    )
    await vi.waitFor(() => {
      expect(wrapper.get('h1').text()).toBe('Team Rex')
      expect(players(wrapper)).toEqual(['Ana López'])
    })
  })

  it('shows only the team in the address when moving between teams', async () => {
    fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => members([anaOnRex]),
      '/teams/8': () => ok(halcones),
    })
    const { wrapper, router } = await mountApp('/equipos/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López']))

    await router.push('/equipos/8')

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Halcones'))
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este equipo todavía no tiene jugadores.'),
    )
    expect(wrapper.text()).not.toContain('Ana López')
  })

  it('goes back home', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex) })
    const { wrapper, router } = await mountApp('/equipos/7', { token: '1|abc' })

    await wrapper
      .findAll('a')
      .find((link) => link.text() === '‹ Inicio')
      ?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
  })
})
