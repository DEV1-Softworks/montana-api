import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { anaOnRex, fakeApi, ok, teamRex } from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import {
  failingFetch,
  jsonResponse,
  sentHeaders,
  setDeviceOnline,
  settle,
} from '@/__tests__/helpers'
import { MY_INVITATIONS_KEY, type MyInvitation } from '@/api/invitations'
import { readCache, writeCache } from '@/lib/cache'
import { reportNetworkFailure } from '@/lib/connectivity'
import { pendingCount } from '@/lib/outbox'

const halcones = { ...teamRex, id: 8, team_name: 'Halcones', sport: 2 }

/** Carlos captains Rex and invited Ana, who is signed in. */
const fromRex: MyInvitation = {
  team_id: 7,
  team: { id: 7, team_name: 'Team Rex', sport: 1 },
  captain: { id: 9, name: 'carlos9', first_name: 'Carlos', last_name: 'Peña' },
}
const fromHalcones: MyInvitation = {
  team_id: 8,
  team: { id: 8, team_name: 'Halcones', sport: 2 },
  captain: { id: 5, name: 'dana', first_name: null, last_name: null },
}

type Answers = NonNullable<Parameters<typeof fakeApi>[0]>

/** The API for Ana, invited as told. Accepting puts her on the team. */
function api(invitations: MyInvitation[] = [fromRex], answers: Answers = {}) {
  let playsOn: (typeof teamRex)[] = []

  return fakeApi({
    '/user/invitations': () => ok(invitations),
    '/user/teams': () => ok(playsOn),
    '/user/invitations/7': (init) => {
      if (init.method === 'PUT') {
        playsOn = [teamRex]
      }

      return jsonResponse(200, { success: true, data: teamRex })
    },
    ...answers,
  })
}

const open = async () => await mountApp('/', { token: '1|abc' })
const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="invitations-title"]')

function button(wrapper: VueWrapper, label: string) {
  const found = card(wrapper)
    .findAll('button')
    .find((candidate) => candidate.attributes('aria-label') === label)

  if (!found) {
    throw new Error(`No button "${label}" in: ${wrapper.text()}`)
  }

  return found
}

const ACCEPT_REX = 'Aceptar la invitación de Team Rex'
const DECLINE_REX = 'Rechazar la invitación de Team Rex'

function answers(fetchMock: ReturnType<typeof fakeApi>, method: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => /\/user\/invitations\/\d+$/.test(String(url)) && init?.method === method,
  )
}

function playsOn(wrapper: VueWrapper) {
  return wrapper
    .get('[aria-labelledby="player-teams-title"]')
    .findAll('a.list__link strong')
    .map((name) => name.text())
}

/** Home once it lists the invitations. */
async function opened(): Promise<Awaited<ReturnType<typeof open>>> {
  const app = await open()
  await vi.waitFor(() => expect(card(app.wrapper).exists()).toBe(true))

  return app
}

describe('HomeView, invitations to play on a team', () => {
  it('has no card when nobody invited the user', async () => {
    api([])
    const { wrapper } = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Actualizado:'))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
  })

  it('lists each team that invited them, with who captains it, before anything else', async () => {
    api([fromHalcones, fromRex])
    const { wrapper } = await opened()

    expect(card(wrapper).get('h2').text()).toBe('Invitaciones')
    const items = card(wrapper).findAll('li')
    expect(items.map((item) => item.get('a').text())).toEqual(['Halcones', 'Team Rex'])
    expect(items[0]!.text()).toContain('Fútbol americano · Te invita dana a jugar.')
    expect(items[1]!.text()).toContain('Fútbol soccer · Te invita Carlos Peña a jugar.')
    expect(items[1]!.findAll('button').map((each) => each.text())).toEqual(['Aceptar', 'Rechazar'])
    // They can look at the team before answering.
    expect(items[1]!.get('a').attributes('href')).toBe('/teams/7')
    // Ahead of the teams they already have.
    const titles = wrapper.findAll('section.card h2').map((title) => title.text())
    expect(titles[0]).toBe('Invitaciones')
    // Not on the team until they accept.
    expect(playsOn(wrapper)).toEqual([])
  })

  it('says so when the API does not tell who captains the team', async () => {
    api([{ ...fromRex, captain: null }])
    const { wrapper } = await opened()

    expect(card(wrapper).get('li').text()).toContain('Fútbol soccer · Te invitan a jugar.')
  })

  it('tells the team’s branch, when it has chosen one', async () => {
    api([fromHalcones, { ...fromRex, team: { ...fromRex.team, branch: 2 } }])
    const { wrapper } = await opened()

    const items = card(wrapper).findAll('li')
    expect(items[0]!.text()).toContain('Fútbol americano · Te invita dana a jugar.')
    expect(items[1]!.text()).toContain(
      'Fútbol soccer · Rama femenil · Te invita Carlos Peña a jugar.',
    )
  })

  it('opens the team from its invitation', async () => {
    api()
    const { wrapper, router } = await opened()

    await card(wrapper).get('li a').trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/teams/7'))
  })

  it('puts the user on the team once they accept', async () => {
    const answer = deferred<Response>()
    const fetchMock = api([fromHalcones, fromRex], { '/user/invitations/7': () => answer.promise })
    const { wrapper } = await opened()
    await writeCache('player-teams', [])

    await button(wrapper, ACCEPT_REX).trigger('click')
    // While it is on its way nothing else can be answered, nor this one twice.
    await vi.waitFor(() =>
      expect(
        card(wrapper)
          .findAll('button')
          .every((each) => each.attributes('disabled') !== undefined),
      ).toBe(true),
    )
    await button(wrapper, ACCEPT_REX).trigger('click')
    await button(wrapper, 'Rechazar la invitación de Halcones').trigger('click')
    answer.resolve(jsonResponse(200, { success: true, data: teamRex }))

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe('Ya juegas en Team Rex.'),
    )
    expect(answers(fetchMock, 'PUT')).toHaveLength(1)
    expect(answers(fetchMock, 'DELETE')).toHaveLength(0)
    const [url] = answers(fetchMock, 'PUT')[0]!
    expect(String(url)).toMatch(/\/user\/invitations\/7$/)
    const headers = sentHeaders(
      fetchMock,
      fetchMock.mock.calls.indexOf(answers(fetchMock, 'PUT')[0]!),
    )
    expect(headers.Authorization).toBe('Bearer 1|abc')
    // The team is theirs at once, and the invitation is answered.
    await vi.waitFor(() => expect(playsOn(wrapper)).toEqual(['Team Rex']))
    expect(
      card(wrapper)
        .findAll('li a')
        .map((each) => each.text()),
    ).toEqual(['Halcones'])
    await expect(readCache<MyInvitation[]>(MY_INVITATIONS_KEY)).resolves.toMatchObject({
      data: [fromHalcones],
    })
    // The other one can be answered now.
    expect(
      button(wrapper, 'Rechazar la invitación de Halcones').attributes('disabled'),
    ).toBeUndefined()
    // An answer never waits on the device.
    expect(pendingCount.value).toBe(0)
  })

  it('keeps saying they joined after the last invitation is answered', async () => {
    api()
    const { wrapper } = await opened()

    await button(wrapper, ACCEPT_REX).trigger('click')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe('Ya juegas en Team Rex.'),
    )
    expect(card(wrapper).findAll('li')).toHaveLength(0)
    await vi.waitFor(() => expect(playsOn(wrapper)).toEqual(['Team Rex']))
  })

  it('turns an invitation down, and the user stays off the team', async () => {
    const fetchMock = api([fromRex, fromHalcones])
    const { wrapper } = await opened()

    await button(wrapper, DECLINE_REX).trigger('click')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe(
        'Rechazaste la invitación de Team Rex.',
      ),
    )
    expect(answers(fetchMock, 'DELETE')).toHaveLength(1)
    expect(String(answers(fetchMock, 'DELETE')[0]![0])).toMatch(/\/user\/invitations\/7$/)
    expect(answers(fetchMock, 'PUT')).toHaveLength(0)
    expect(
      card(wrapper)
        .findAll('li a')
        .map((each) => each.text()),
    ).toEqual(['Halcones'])
    expect(playsOn(wrapper)).toEqual([])
    await expect(readCache<MyInvitation[]>(MY_INVITATIONS_KEY)).resolves.toMatchObject({
      data: [fromHalcones],
    })

    // What was said of the last answer makes way for the next one.
    api([fromHalcones], {
      '/user/invitations/8': () => jsonResponse(200, { success: true, data: halcones }),
    })
    await button(wrapper, 'Aceptar la invitación de Halcones').trigger('click')
    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe('Ya juegas en Halcones.'),
    )
    expect(card(wrapper).text()).not.toContain('Rechazaste')
  })

  it('says so when the invitation is gone, and stops offering it', async () => {
    api([fromRex], {
      '/user/invitations/7': () =>
        jsonResponse(404, { success: false, message: 'La invitación ya no está disponible.' }),
    })
    const { wrapper } = await opened()

    await button(wrapper, ACCEPT_REX).trigger('click')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--error').text()).toBe(
        'La invitación de Team Rex ya no está disponible.',
      ),
    )
    expect(card(wrapper).findAll('li')).toHaveLength(0)
    expect(card(wrapper).find('.alert--success').exists()).toBe(false)
    expect(playsOn(wrapper)).toEqual([])
    await expect(readCache<MyInvitation[]>(MY_INVITATIONS_KEY)).resolves.toMatchObject({ data: [] })
  })

  it('keeps the invitation and says why when the answer could not be given', async () => {
    api([fromRex], {
      '/user/invitations/7': () => jsonResponse(503, { message: 'Service Unavailable' }),
    })
    const { wrapper } = await opened()

    await button(wrapper, ACCEPT_REX).trigger('click')

    await vi.waitFor(() => expect(card(wrapper).find('.alert--error').exists()).toBe(true))
    expect(card(wrapper).findAll('li')).toHaveLength(1)
    expect(button(wrapper, ACCEPT_REX).attributes('disabled')).toBeUndefined()
    expect(playsOn(wrapper)).toEqual([])
    expect(pendingCount.value).toBe(0)
  })

  it('needs a connection to answer, and shows the saved ones without one', async () => {
    await writeCache<MyInvitation[]>(MY_INVITATIONS_KEY, [fromRex])
    setDeviceOnline(false)
    const fetchMock = failingFetch()
    reportNetworkFailure()
    const { wrapper } = await opened()

    expect(card(wrapper).get('li a').text()).toBe('Team Rex')
    expect(card(wrapper).text()).toContain('Necesitas conexión para responder.')
    expect(button(wrapper, ACCEPT_REX).attributes('disabled')).toBeDefined()
    expect(button(wrapper, DECLINE_REX).attributes('disabled')).toBeDefined()

    await button(wrapper, ACCEPT_REX).trigger('click')
    await settle()

    expect(answers(fetchMock, 'PUT')).toHaveLength(0)
    expect(pendingCount.value).toBe(0)
    expect(card(wrapper).findAll('li')).toHaveLength(1)
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    api([fromRex], {
      '/user/invitations/7': () => jsonResponse(401, { message: 'Unauthenticated.' }),
    })
    const { wrapper, auth, router } = await opened()

    await button(wrapper, DECLINE_REX).trigger('click')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('names the captain as teammates see them, never by their email', async () => {
    api([{ ...fromRex, captain: anaOnRex.user }])
    const { wrapper } = await opened()

    expect(card(wrapper).get('li').text()).toContain('Te invita Ana López a jugar.')
    expect(card(wrapper).text()).not.toContain('@')
  })
})
