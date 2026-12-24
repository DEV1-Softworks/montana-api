import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, sentHeaders, settle } from '@/__tests__/helpers'
import type { PublicUser } from '@/api/profile'
import { readCache, writeCache } from '@/lib/cache'
import { flush, pendingCount } from '@/lib/outbox'

const halcones = { ...teamRex, id: 8, team_name: 'Halcones', foundation_date: '2024-02-01' }

function players(wrapper: VueWrapper) {
  return wrapper.findAll('.card .list li .player__name').map((item) => item.text())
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
            user_id: 3,
            user: { id: 3, name: 'carla', first_name: 'Álvaro', last_name: '' },
          },
        ]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(3))
    expect(wrapper.get('h1').text()).toBe('Team Rex')
    expect(wrapper.text()).toContain('Fútbol soccer')
    expect(wrapper.text()).toContain('Rama varonil')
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('1 jugador'))
    expect(wrapper.text()).not.toContain('1 jugadores')
  })

  it('says when the team has no players yet', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este equipo todavía no tiene jugadores.'),
    )
  })

  it('says the team was not found', async () => {
    fakeApi({
      '/teams/7/members': () =>
        jsonResponse(404, { success: false, message: 'No se encontró el equipo.' }),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este equipo.'))
    expect(wrapper.find('h1').exists()).toBe(false)
  })

  it('explains why someone off the team cannot see its players', async () => {
    const message = 'Solo el capitán y los jugadores del equipo pueden ver a sus integrantes.'
    fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => jsonResponse(403, { success: false, message }),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.get('.card [role="alert"]').text()).toBe(message))
    expect(wrapper.get('h1').text()).toBe('Team Rex')
  })

  it('keeps showing the saved team without signal', async () => {
    await writeCache('team:7', teamRex)
    await writeCache('team-members:7', [anaOnRex])
    failingFetch()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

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
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López']))

    await router.push('/teams/8')

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Halcones'))
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este equipo todavía no tiene jugadores.'),
    )
    expect(wrapper.text()).not.toContain('Ana López')
  })

  it('goes back home', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex) })
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })

    await wrapper
      .findAll('a')
      .find((link) => link.text() === '‹ Inicio')
      ?.trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('home'))
  })
})

describe('TeamView, dropping players', () => {
  it('lets only the captain drop players, and edit the team', async () => {
    fakeApi({ '/teams/7': () => ok(teamRex), '/teams/7/members': () => members([anaOnRex]) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López']))
    expect(wrapper.findAll('button').map((each) => each.text())).not.toContain('Quitar')
    expect(wrapper.findAll('a').map((each) => each.text())).not.toContain('Editar equipo')
  })

  it('asks before dropping a player, and can be cancelled', async () => {
    const fetchMock = captainOfRex()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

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
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))
    failingFetch()

    await captainDropsAna(wrapper)

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['beto99']))
    expect(pendingCount.value).toBe(1)

    // Still gone after leaving the page and coming back, from the saved copy.
    await router.push('/')
    await router.push('/teams/7')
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))
    await button(wrapper, 'Salir del equipo').trigger('click')
    expect(wrapper.text()).toContain(
      '¿Salir de Team Rex? Ya no verás a sus jugadores, y solo el capitán podrá volver a invitarte.',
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))
    // Team, roster, its matches, who is suspended, the user's teams and
    // who is signed in.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6))
    await settle()
    expect(wrapper.text()).not.toContain('Salir del equipo')
  })

  it('lets a captain who also plays leave, rather than drop themselves', async () => {
    anaOnRexTeam({ '/teams': () => ok([teamRex]) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => button(wrapper, 'Quitar a beto99'))
    expect(() => button(wrapper, 'Quitar a Ana López')).toThrow()
    expect(button(wrapper, 'Salir del equipo').exists()).toBe(true)
  })

  it('leaves without signal and stays left after coming back to the page', async () => {
    anaOnRexTeam()
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => button(wrapper, 'Salir del equipo'))
    failingFetch()

    await anaLeaves(wrapper)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Saliste de Team Rex.'))
    expect(pendingCount.value).toBe(1)

    await router.push('/')
    await router.push('/teams/7')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Saliste de Team Rex.'))
    expect(players(wrapper)).toEqual([])
  })

  it('stays on the team and explains why when the API refuses', async () => {
    const message = 'No se encontró el equipo.'
    anaOnRexTeam({ '/teams/members/drop': () => jsonResponse(404, { success: false, message }) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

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
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(button(wrapper, 'Salir del equipo').exists()).toBe(true))
  })
})

describe('TeamView, inviting players', () => {
  /** Someone Rex's captain finds by email. */
  const dani: PublicUser = { id: 4, name: 'dani', first_name: 'Daniela', last_name: 'Soto' }

  function addCard(wrapper: VueWrapper) {
    return wrapper.get('[aria-labelledby="add-title"]')
  }

  async function searchFor(wrapper: VueWrapper, email: string) {
    await vi.waitFor(() => addCard(wrapper))
    await addCard(wrapper).get('input').setValue(email)
    await addCard(wrapper).get('form').trigger('submit')
  }

  async function captainInvitesDani(wrapper: VueWrapper) {
    await searchFor(wrapper, 'dani@example.com')
    await vi.waitFor(() => button(wrapper, 'Sí, invitar'))
    await button(wrapper, 'Sí, invitar').trigger('click')
  }

  function callsTo(fetchMock: ReturnType<typeof fakeApi>, path: string, method?: string) {
    return fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith(path) && (method === undefined || init?.method === method),
    )
  }

  const INVITATIONS = '/teams/7/invitations'
  const inviteCalls = (fetchMock: ReturnType<typeof fakeApi>) =>
    callsTo(fetchMock, INVITATIONS, 'POST')

  /** Who the captain invited and hasn't answered, each with how it stands. */
  function invited(wrapper: VueWrapper) {
    return wrapper
      .findAll('.invited__who')
      .map((item) => [item.get('.invited__name').text(), item.get('.invited__state').text()])
  }

  const daniInvited = { team_id: 7, user_id: 4, user: dani }

  /** Rex as its captain sees it, with Dani to be found by email. */
  function captainFindingDani(answers: Parameters<typeof fakeApi>[0] = {}) {
    return captainOfRex({ '/users/lookup': () => ok(dani), ...answers })
  }

  it('is offered only to the captain', async () => {
    const fetchMock = fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => members([anaOnRex]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López']))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6))
    await settle()
    expect(wrapper.find('[aria-labelledby="add-title"]').exists()).toBe(false)
  })

  it('finds a player by email and invites them once the captain confirms', async () => {
    const fetchMock = captainFindingDani()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, '  dani@example.com ')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain(
        '¿Invitar a Daniela Soto a Team Rex? Se unirá cuando acepte.',
      ),
    )
    expect(addCard(wrapper).get('h2').text()).toBe('Invitar jugador')
    const [, lookup] = callsTo(fetchMock, '/users/lookup')[0]!
    expect(JSON.parse(String(lookup?.body))).toEqual({ email: 'dani@example.com' })
    expect(lookup?.headers).toMatchObject({ Authorization: 'Bearer 1|abc' })
    expect(inviteCalls(fetchMock)).toHaveLength(0)

    await button(wrapper, 'Sí, invitar').trigger('click')

    // She is not on the team until she accepts.
    await vi.waitFor(() => expect(invited(wrapper).map(([name]) => name)).toEqual(['Daniela Soto']))
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
    expect(wrapper.text()).toContain('2 jugadores')
    expect(addCard(wrapper).text()).toContain(
      'Invitaste a Daniela Soto. Se unirá al equipo cuando acepte.',
    )
    expect(addCard(wrapper).get('input').element.value).toBe('')
    expect(wrapper.text()).not.toContain('¿Invitar')
    await vi.waitFor(() => expect(inviteCalls(fetchMock)).toHaveLength(1))
    const [, invite] = inviteCalls(fetchMock)[0]!
    // Only what the API needs: Dani's names stay on the device.
    expect(JSON.parse(String(invite?.body))).toEqual({ user_id: 4 })
    expect(invite?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(async () =>
      expect((await readCache('team-invitations:7'))?.data).toEqual([daniInvited]),
    )
    expect((await readCache('team-members:7'))?.data).toEqual([anaOnRex, betoOnRex])
    expect(pendingCount.value).toBe(0)
    await vi.waitFor(() =>
      expect(invited(wrapper)).toEqual([['Daniela Soto', 'Esperando su respuesta']]),
    )
    expect(wrapper.text()).toContain('Invitaste a Daniela Soto.')
  })

  it('can be cancelled', async () => {
    const fetchMock = captainFindingDani()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await searchFor(wrapper, 'dani@example.com')
    await vi.waitFor(() => button(wrapper, 'Sí, invitar'))

    await button(wrapper, 'Cancelar').trigger('click')

    expect(wrapper.text()).not.toContain('¿Invitar')
    expect(invited(wrapper)).toEqual([])
    expect(inviteCalls(fetchMock)).toHaveLength(0)
  })

  it('lists who has not answered', async () => {
    const abel = { id: 5, name: 'abel', first_name: null, last_name: null }
    const fetchMock = captainFindingDani({
      [INVITATIONS]: () => ok([daniInvited, { team_id: 7, user_id: 5, user: abel }]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    // By name, like the players.
    await vi.waitFor(() =>
      expect(invited(wrapper)).toEqual([
        ['abel', 'Esperando su respuesta'],
        ['Daniela Soto', 'Esperando su respuesta'],
      ]),
    )
    expect(wrapper.text()).toContain('Invitaciones sin responder')
    expect(wrapper.text()).toContain('Se unen al equipo cuando aceptan.')
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
    expect(callsTo(fetchMock, INVITATIONS)).toHaveLength(1)
  })

  it('lists who has not answered on a team that has no players yet', async () => {
    captainFindingDani({
      '/teams/7/members': () => members([]),
      [INVITATIONS]: () => ok([daniInvited]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await vi.waitFor(() =>
      expect(invited(wrapper)).toEqual([['Daniela Soto', 'Esperando su respuesta']]),
    )
    expect(wrapper.text()).toContain('Este equipo todavía no tiene jugadores.')
    expect(players(wrapper)).toEqual([])

    // And it can be taken back from there.
    await button(wrapper, 'Cancelar la invitación de Daniela Soto').trigger('click')
    await button(wrapper, 'Sí, cancelarla').trigger('click')
    await vi.waitFor(() => expect(invited(wrapper)).toEqual([]))
    expect(wrapper.text()).toContain('Cancelaste la invitación de Daniela Soto.')
    await flush()
    await settle()
  })

  it('does not tell the team’s players who else was invited, nor asks for them', async () => {
    const asPlayer = fakeApi({
      '/teams/7': () => ok(teamRex),
      '/teams/7/members': () => members([anaOnRex, betoOnRex]),
      [INVITATIONS]: () => ok([daniInvited]),
    })
    const player = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(player.wrapper)).toHaveLength(2))
    await settle()
    expect(invited(player.wrapper)).toEqual([])
    expect(player.wrapper.text()).not.toContain('Invitaciones sin responder')
    expect(callsTo(asPlayer, INVITATIONS)).toHaveLength(0)
  })

  it('says when the player already has an invitation', async () => {
    const fetchMock = captainFindingDani({ [INVITATIONS]: () => ok([daniInvited]) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(invited(wrapper)).toHaveLength(1))

    await searchFor(wrapper, 'dani@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain(
        'Daniela Soto ya tiene una invitación sin responder.',
      ),
    )
    expect(() => button(wrapper, 'Sí, invitar')).toThrow()
    expect(inviteCalls(fetchMock)).toHaveLength(0)
  })

  it('takes an invitation back once the captain confirms', async () => {
    const fetchMock = captainFindingDani({
      [INVITATIONS]: () => ok([daniInvited]),
      [`${INVITATIONS}/4`]: () => jsonResponse(200, { success: true }),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(invited(wrapper)).toHaveLength(1))

    await button(wrapper, 'Cancelar la invitación de Daniela Soto').trigger('click')
    expect(wrapper.text()).toContain('¿Cancelar la invitación de Daniela Soto?')
    // Not yet: the captain can think again.
    await button(wrapper, 'No').trigger('click')
    expect(wrapper.text()).not.toContain('¿Cancelar la invitación')
    expect(invited(wrapper)).toHaveLength(1)

    await button(wrapper, 'Cancelar la invitación de Daniela Soto').trigger('click')
    await button(wrapper, 'Sí, cancelarla').trigger('click')

    await vi.waitFor(() => expect(invited(wrapper)).toEqual([]))
    expect(wrapper.text()).toContain('Cancelaste la invitación de Daniela Soto.')
    expect(wrapper.text()).not.toContain('Invitaciones sin responder')
    await vi.waitFor(() => expect(callsTo(fetchMock, `${INVITATIONS}/4`, 'DELETE')).toHaveLength(1))
    await vi.waitFor(async () => expect((await readCache('team-invitations:7'))?.data).toEqual([]))
    expect(pendingCount.value).toBe(0)
    // And she can be invited again.
    await searchFor(wrapper, 'dani@example.com')
    await vi.waitFor(() => button(wrapper, 'Sí, invitar'))
  })

  it('lets a captain who finds themselves join at once, with nobody to ask', async () => {
    const himself = { id: carlos.id, name: 'Carlos', first_name: null, last_name: null }
    const fetchMock = captainFindingDani({ '/users/lookup': () => ok(himself) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))

    await searchFor(wrapper, 'carlos@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain(
        'Es tu propio correo. ¿Jugar tú también en Team Rex?',
      ),
    )
    expect(() => button(wrapper, 'Sí, invitar')).toThrow()
    await button(wrapper, 'Sí, jugar').trigger('click')

    await vi.waitFor(() => expect(players(wrapper)).toEqual(['Ana López', 'beto99', 'Carlos']))
    expect(invited(wrapper)).toEqual([])
    expect(addCard(wrapper).text()).toContain('Ya juegas en el equipo.')
    await vi.waitFor(() => expect(inviteCalls(fetchMock)).toHaveLength(1))
    expect(JSON.parse(String(inviteCalls(fetchMock)[0]![1]?.body))).toEqual({ user_id: 9 })
    await vi.waitFor(async () =>
      expect((await readCache('team-members:7'))?.data).toEqual([
        anaOnRex,
        betoOnRex,
        { team_id: 7, user_id: 9, user: himself },
      ]),
    )
    expect((await readCache('team-invitations:7'))?.data).toEqual([])

    // Found again, there is nothing left to do.
    await searchFor(wrapper, 'carlos@example.com')
    await vi.waitFor(() => expect(addCard(wrapper).text()).toContain('Ya juegas en el equipo.'))
    expect(() => button(wrapper, 'Sí, jugar')).toThrow()
  })

  it('forgets what it found once the captain types another email', async () => {
    captainFindingDani()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await captainInvitesDani(wrapper)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Invitaste a Daniela Soto'))
    await searchFor(wrapper, 'dani@example.com')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Daniela Soto ya tiene una invitación sin responder.'),
    )

    await addCard(wrapper).get('input').setValue('otro@example.com')

    expect(addCard(wrapper).text()).not.toContain('Daniela Soto')
    expect(addCard(wrapper).text()).not.toContain('Invitaste a')
  })

  it('searches once while a search is under way', async () => {
    const answer = deferred<Response>()
    const fetchMock = captainFindingDani({ '/users/lookup': () => answer.promise })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => addCard(wrapper))
    await addCard(wrapper).get('input').setValue('dani@example.com')

    await addCard(wrapper).get('form').trigger('submit')
    await addCard(wrapper).get('form').trigger('submit')

    expect(addCard(wrapper).get('button[type="submit"]').text()).toBe('Buscando…')
    answer.resolve(ok(dani))
    await vi.waitFor(() => button(wrapper, 'Sí, invitar'))
    expect(callsTo(fetchMock, '/users/lookup')).toHaveLength(1)
    expect(addCard(wrapper).get('button[type="submit"]').text()).toBe('Buscar')
  })

  it('asks for an email before searching', async () => {
    const fetchMock = captainFindingDani()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, '   ')

    expect(addCard(wrapper).text()).toContain('Escribe el correo del jugador.')
    expect(addCard(wrapper).get('input').attributes('aria-invalid')).toBe('true')
    expect(callsTo(fetchMock, '/users/lookup')).toHaveLength(0)
  })

  it('says when nobody has that email', async () => {
    captainOfRex()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, 'nadie@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).get('[role="alert"]').text()).toBe(
        'No encontramos a nadie con ese correo. Revisa que sea el mismo con el que se registró en Montana.',
      ),
    )
    expect(() => button(wrapper, 'Sí, invitar')).toThrow()
  })

  it('says when the player is already on the team', async () => {
    const fetchMock = captainFindingDani({ '/users/lookup': () => ok(betoOnRex.user) })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => expect(players(wrapper)).toHaveLength(2))

    await searchFor(wrapper, 'beto@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain('beto99 ya está en el equipo.'),
    )
    expect(() => button(wrapper, 'Sí, invitar')).toThrow()
    expect(inviteCalls(fetchMock)).toHaveLength(0)
  })

  it('shows the API’s explanation of an email it refuses', async () => {
    const message = 'El correo debe ser una dirección válida.'
    captainFindingDani({
      '/users/lookup': () => jsonResponse(400, { success: false, error: { email: [message] } }),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, 'dani@example')

    await vi.waitFor(() => expect(addCard(wrapper).text()).toContain(message))
    expect(addCard(wrapper).get('input').attributes('aria-invalid')).toBe('true')
  })

  it('asks the captain to wait after too many searches', async () => {
    captainFindingDani({
      '/users/lookup': () =>
        jsonResponse(429, { success: false, message: 'Hiciste demasiadas búsquedas.' }),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, 'dani@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain(
        'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
      ),
    )
  })

  it('needs a connection to search', async () => {
    captainFindingDani()
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await vi.waitFor(() => addCard(wrapper))
    failingFetch()

    await searchFor(wrapper, 'dani@example.com')

    await vi.waitFor(() =>
      expect(addCard(wrapper).text()).toContain(
        'No se pudo conectar con Montana. Revisa tu señal e inténtalo de nuevo.',
      ),
    )
    expect(addCard(wrapper).text()).toContain('Necesitas conexión para buscar jugadores.')
  })

  it('ends the session when the API no longer accepts it', async () => {
    captainFindingDani({
      '/users/lookup': () => jsonResponse(401, { message: 'Unauthenticated.' }),
    })
    const { wrapper, auth, router } = await mountApp('/teams/7', { token: '1|abc' })

    await searchFor(wrapper, 'dani@example.com')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('invites a player found before the signal dropped, and sends it when it returns', async () => {
    captainFindingDani()
    const { wrapper, router } = await mountApp('/teams/7', { token: '1|abc' })
    await searchFor(wrapper, 'dani@example.com')
    await vi.waitFor(() => button(wrapper, 'Sí, invitar'))
    failingFetch()

    await button(wrapper, 'Sí, invitar').trigger('click')

    await vi.waitFor(() => expect(invited(wrapper)).toEqual([['Daniela Soto', 'Por enviar']]))
    expect(pendingCount.value).toBe(1)

    // Still listed after leaving the page and coming back, from the outbox.
    await router.push('/')
    await router.push('/teams/7')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Team Rex'))
    await vi.waitFor(() => expect(invited(wrapper)).toEqual([['Daniela Soto', 'Por enviar']]))
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])

    const fetchMock = captainFindingDani()
    await flush()

    expect(inviteCalls(fetchMock)).toHaveLength(1)
    expect(pendingCount.value).toBe(0)
    await vi.waitFor(() =>
      expect(invited(wrapper)).toEqual([['Daniela Soto', 'Esperando su respuesta']]),
    )
    expect(players(wrapper)).toEqual(['Ana López', 'beto99'])
  })

  it('takes the invitation back off and explains why when the API refuses', async () => {
    const message = 'Solo el capitán puede invitar jugadores al equipo.'
    captainFindingDani({
      [INVITATIONS]: (init) =>
        init.method === 'POST' ? jsonResponse(403, { success: false, message }) : ok([]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })

    await captainInvitesDani(wrapper)

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Invitar a Daniela Soto a Team Rex»: ${message}`,
      ),
    )
    expect(invited(wrapper)).toEqual([])
    expect(wrapper.text()).not.toContain('Invitaste a')
  })

  it('lets the captain take back an invitation that is still waiting to be sent', async () => {
    const fetchMock = captainFindingDani({
      [INVITATIONS]: (init) =>
        init.method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : ok([]),
    })
    const { wrapper } = await mountApp('/teams/7', { token: '1|abc' })
    await captainInvitesDani(wrapper)
    await vi.waitFor(() => expect(pendingCount.value).toBe(1))
    await vi.waitFor(() => expect(invited(wrapper)).toEqual([['Daniela Soto', 'Por enviar']]))

    await button(wrapper, 'Cancelar la invitación de Daniela Soto').trigger('click')
    await button(wrapper, 'Sí, cancelarla').trigger('click')

    await vi.waitFor(() => expect(invited(wrapper)).toEqual([]))
    expect(wrapper.text()).toContain('Cancelaste la invitación de Daniela Soto.')
    // Both wait their turn: the API gets them in the order they were made.
    expect(pendingCount.value).toBe(2)
    expect(callsTo(fetchMock, `${INVITATIONS}/4`)).toHaveLength(0)
  })
})
