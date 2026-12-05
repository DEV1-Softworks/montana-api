import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, sentHeaders, settle } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
import { flush, pendingCount } from '@/lib/outbox'

const halcones = { ...teamRex, id: 8, team_name: 'Halcones', foundation_date: '2024-02-01' }

function players(wrapper: VueWrapper) {
  return wrapper.findAll('.card .list li .player > span').map((item) => item.text())
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper
    .findAll('button')
    .find((candidate) => candidate.text() === text || candidate.attributes('aria-label') === text)

  if (!found) {
    throw new Error(`No button "${text}" in: ${wrapper.text()}`)
  }

  return found
}

/** Rex's captain, who doesn't play on it. */
const carlos = { id: 9, name: 'Carlos', email: 'carlos@example.com', profile: null }

/** Rex as its captain sees it: Ana and Beto play on it. */
function captainOfRex(answers: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    '/user': () => ok(carlos),
    '/teams': () => ok([teamRex]),
    '/teams/7': () => ok(teamRex),
    '/teams/7/members': () => members([anaOnRex, betoOnRex]),
    ...answers,
  })
}

async function captainDropsAna(wrapper: VueWrapper) {
  await vi.waitFor(() => button(wrapper, 'Quitar a Ana López'))
  await button(wrapper, 'Quitar a Ana López').trigger('click')
  await button(wrapper, 'Sí, quitar').trigger('click')
}

function dropCalls(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/teams/members/drop'))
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

describe('TeamView, dropping players', () => {
  it('lets only the captain drop players', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex), '/teams/7/members': () => members([anaOnRex]) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López']))
    expect(wrapper.findAll('button').map((each) => each.text())).not.toContain('Quitar')
  })

  it('asks before dropping a player, and can be cancelled', async () => {
    const fetchMock = captainOfRex()
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })
    await vi.waitFor(() => button(wrapper, 'Quitar a Ana López'))

    await button(wrapper, 'Quitar a Ana López').trigger('click')
    expect(wrapper.text()).toContain('¿Quitar a Ana López del equipo?')

    await button(wrapper, 'Cancelar').trigger('click')
    expect(wrapper.text()).not.toContain('¿Quitar')
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
    expect(dropCalls(fetchMock)).toHaveLength(0)
  })

  it('drops a player once the captain confirms', async () => {
    const fetchMock = captainOfRex()
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await captainDropsAna(wrapper)

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['beto99']))
    expect(wrapper.text()).toContain('Quitaste a Ana López del equipo.')
    expect(wrapper.text()).toContain('1 jugador')
    await vi.waitFor(() => expect(dropCalls(fetchMock)).toHaveLength(1))
    const [, init] = dropCalls(fetchMock)[0]!
    expect(JSON.parse(String(init?.body))).toEqual({ team_id: 7, user_id: 1 })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(async () =>
      expect((await readCache('team-members:7'))?.data).toEqual([betoOnRex]),
    )
  })

  it('drops a player without signal and sends it when the signal returns', async () => {
    captainOfRex()
    const { wrapper, router } = await mountApp('/equipos/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))
    failingFetch()

    await captainDropsAna(wrapper)

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['beto99']))
    expect(pendingCount.value).toBe(1)

    // Still gone after leaving the page and coming back, from the saved copy.
    await router.push('/')
    await router.push('/equipos/7')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
    await vi.waitFor(() => expect(players(wrapper)).toEqual(['beto99']))

    const fetchMock = captainOfRex()
    await flush()

    expect(dropCalls(fetchMock)).toHaveLength(1)
    expect(pendingCount.value).toBe(0)
    expect(players(wrapper)).toEqual(['beto99'])
    expect((await readCache('team-members:7'))?.data).toEqual([betoOnRex])
  })

  it('keeps the player off the list when it refreshes before the change is sent', async () => {
    const fetchMock = captainOfRex({
      '/teams/members/drop': () => Promise.reject(new TypeError('Failed to fetch')),
    })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })
    const rosterCalls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/teams/7/members')).length

    await captainDropsAna(wrapper)
    await vi.waitFor(() => expect(pendingCount.value).toBe(1))

    // The API still lists Ana: it hasn't received the change yet.
    await button(wrapper, 'Actualizar').trigger('click')
    await vi.waitFor(() => expect(rosterCalls()).toBe(2))
    await vi.waitFor(() =>
      expect(button(wrapper, 'Actualizar').attributes('aria-busy')).toBeUndefined(),
    )
    expect(players(wrapper)).toEqual(['beto99'])
    expect((await readCache('team-members:7'))?.data).toEqual([anaOnRex, betoOnRex])
  })

  it('shows the player again and explains why when the API refuses', async () => {
    const message = 'Solo el capitán puede quitar a otros jugadores del equipo.'
    captainOfRex({ '/teams/members/drop': () => jsonResponse(403, { success: false, message }) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await captainDropsAna(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Quitar a Ana López de Team Rex»: ${message}`,
      ),
    )
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
    expect(wrapper.text()).not.toContain('Quitaste a')
  })
})

describe('TeamView, leaving the team', () => {
  /** Rex as Ana, one of its players, sees it. */
  function anaOnRexTeam(answers: Parameters<typeof fakeApi>[0] = {}) {
    return fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => members([anaOnRex, betoOnRex]),
      ...answers,
    })
  }

  async function anaLeaves(wrapper: VueWrapper) {
    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))
    await button(wrapper, 'Salir del equipo').trigger('click')
    await button(wrapper, 'Sí, salir').trigger('click')
  }

  it('lets a player leave once they confirm', async () => {
    const fetchMock = anaOnRexTeam()
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))
    await button(wrapper, 'Salir del equipo').trigger('click')
    expect(wrapper.text()).toContain(
      '¿Salir de Team Rex? Ya no verás a sus jugadores, y solo el capitán podrá volver a agregarte.',
    )
    await button(wrapper, 'Sí, salir').trigger('click')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Saliste de Team Rex. Ya no verás a sus jugadores.'),
    )
    expect(players(wrapper)).toEqual([])
    expect(
      wrapper
        .findAll('a')
        .find((link) => link.text() === 'Volver al inicio')
        ?.attributes('href'),
    ).toBe('/')
    await vi.waitFor(() => expect(dropCalls(fetchMock)).toHaveLength(1))
    expect(JSON.parse(String(dropCalls(fetchMock)[0]![1]?.body))).toEqual({
      team_id: 7,
      user_id: 1,
    })
    await vi.waitFor(async () =>
      expect((await readCache('team-members:7'))?.data).toEqual([betoOnRex]),
    )
    // Still shown as left once the change is sent.
    expect(wrapper.text()).toContain('Saliste de Team Rex.')
  })

  it('can change their mind', async () => {
    const fetchMock = anaOnRexTeam()
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })
    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))

    await button(wrapper, 'Salir del equipo').trigger('click')
    await button(wrapper, 'Cancelar').trigger('click')

    expect(wrapper.text()).not.toContain('¿Salir')
    expect(button(wrapper, 'Salir del equipo').exists()).toBe(true)
    expect(dropCalls(fetchMock)).toHaveLength(0)
  })

  it('is offered only to players on the team', async () => {
    const fetchMock = fakeApi({
      '/user': () => ok(carlos),
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => members([anaOnRex, betoOnRex]),
    })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))
    // Team, roster, the user's teams and who is signed in.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    await settle()
    expect(wrapper.text()).not.toContain('Salir del equipo')
  })

  it('lets a captain who also plays leave, rather than drop themselves', async () => {
    anaOnRexTeam({ '/teams': () => ok([teamRex]) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => button(wrapper, 'Quitar a beto99'))
    expect(() => button(wrapper, 'Quitar a Ana López')).toThrow()
    expect(button(wrapper, 'Salir del equipo').exists()).toBe(true)
  })

  it('leaves without signal and stays left after coming back to the page', async () => {
    anaOnRexTeam()
    const { wrapper, router } = await mountApp('/equipos/7', { token: '1|abc' })
    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))
    failingFetch()

    await anaLeaves(wrapper)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Saliste de Team Rex.'))
    expect(pendingCount.value).toBe(1)

    await router.push('/')
    await router.push('/equipos/7')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Saliste de Team Rex.'))
    expect(players(wrapper)).toEqual([])
  })

  it('stays on the team and explains why when the API refuses', async () => {
    const message = 'No se encontró el equipo.'
    anaOnRexTeam({ '/teams/members/drop': () => jsonResponse(404, { success: false, message }) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await anaLeaves(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(`No se pudo guardar «Salir de Team Rex»: ${message}`),
    )
    expect(wrapper.text()).not.toContain('Saliste')
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
    expect(button(wrapper, 'Salir del equipo').exists()).toBe(true)
  })

  it('knows who is signed in even before they create a profile', async () => {
    anaOnRexTeam({ '/user': () => ok({ ...ana, profile: null }) })
    const { wrapper } = await mountApp('/equipos/7', { token: '1|abc' })

    await vi.waitFor(() => expect(button(wrapper, 'Salir del equipo').exists()).toBe(true))
  })
})
