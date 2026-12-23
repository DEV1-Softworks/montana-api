import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ana, anaOnRex, betoOnRex, fakeApi, members, ok, teamRex } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import {
  failingFetch,
  jsonResponse,
  sentHeaders,
  setDeviceOnline,
  settle,
} from '@/__tests__/helpers'
import { teamCacheKey, type Team } from '@/api/teams'
import { readCache } from '@/lib/cache'
import { reportNetworkFailure } from '@/lib/connectivity'
import { pendingCount } from '@/lib/outbox'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345'
const ADDRESS = '/teams/7/calendar'
const FEED = `${window.location.origin}/api/v1/public/teams/${TOKEN}/calendar.ics`

const withCalendar: Team = { ...teamRex, calendar_token: TOKEN }
const withoutCalendar: Team = { ...teamRex, calendar_token: null }

type Answers = NonNullable<Parameters<typeof fakeApi>[0]>

/**
 * The API as Team Rex's captain sees it: Ana, who also plays on it. The
 * calendar is on or off as she last left it.
 */
function asCaptain(team: Team = withoutCalendar, answers: Answers = {}) {
  let current = team

  return fakeApi({
    '/user': () => ok(ana),
    '/teams': () => ok([teamRex]),
    '/teams/7': () => ok(current),
    '/teams/7/members': () => members([anaOnRex, betoOnRex]),
    [ADDRESS]: (init) => {
      current = init?.method === 'PUT' ? withCalendar : withoutCalendar

      return jsonResponse(200, {
        success: true,
        message:
          init?.method === 'PUT'
            ? 'Calendario activado correctamente.'
            : 'Calendario desactivado correctamente.',
        data: current,
      })
    },
    ...answers,
  })
}

/** As one of its players sees it: Ana plays on it, and someone else captains it. */
function asPlayer(team: Team, roster = [anaOnRex, betoOnRex]) {
  return fakeApi({
    '/user': () => ok(ana),
    '/teams': () => ok([]),
    '/teams/7': () => ok(team),
    '/teams/7/members': () => members(roster),
  })
}

const open = async () => await mountApp('/teams/7', { token: '1|abc' })
const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="calendar-title"]')
const shown = async (wrapper: VueWrapper) =>
  await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))

function findButton(wrapper: VueWrapper, text: string) {
  return card(wrapper)
    .findAll('button')
    .find((candidate) => candidate.text() === text)
}

async function press(wrapper: VueWrapper, text: string) {
  await vi.waitFor(() => expect(findButton(wrapper, text), text).toBeDefined())
  await findButton(wrapper, text)!.trigger('click')
}

/** The links out of the app, each by what it says. */
const links = (wrapper: VueWrapper) =>
  Object.fromEntries(
    card(wrapper)
      .findAll('a')
      .map((link) => [link.text(), link.attributes('href')]),
  )

function sent(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(ADDRESS))
}

describe('TeamView, the team’s calendar', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('offers the captain to turn it on, and says what that shares', async () => {
    const fetchMock = asCaptain()
    const { wrapper } = await open()
    await shown(wrapper)

    expect(card(wrapper).get('h2').text()).toBe('Calendario')
    expect(card(wrapper).text()).toContain(
      'Actívalo para que tú y tus jugadores tengan los partidos de Team Rex en el calendario del teléfono. Quien tenga su enlace ve los partidos sin tener cuenta.',
    )
    expect(findButton(wrapper, 'Activar calendario')).toBeDefined()
    expect(card(wrapper).findAll('a')).toHaveLength(0)
    // After the matches it is of, before the players.
    expect(wrapper.findAll('section.card h2').map((title) => title.text())).toEqual([
      'Partidos',
      'Calendario',
      'Jugadores',
      'Invitar jugador',
    ])
    expect(sent(fetchMock)).toHaveLength(0)
  })

  it('turns it on at the API and shows how to add it', async () => {
    const fetchMock = asCaptain()
    const { wrapper } = await open()

    await press(wrapper, 'Activar calendario')

    await vi.waitFor(() => expect(card(wrapper).findAll('a')).toHaveLength(2))
    expect(links(wrapper)).toEqual({
      'Agregar a mi calendario': FEED.replace(/^https?:/, 'webcal:'),
      'Agregar a Google Calendar': `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(FEED.replace(/^https?:/, 'webcal:'))}`,
    })
    expect(card(wrapper).get('.calendar-link').text()).toBe(FEED)
    expect(card(wrapper).get('.alert--success').text()).toBe(
      'Calendario activado. Ya pueden agregarlo tú y tus jugadores.',
    )
    expect(card(wrapper).text()).toContain(
      'Agrega los partidos de Team Rex al calendario de tu teléfono. Si un partido cambia de día, cambia ahí también: tu calendario puede tardar hasta un día en enterarse.',
    )
    expect(card(wrapper).text()).toContain(
      'Quien tenga el enlace ve los partidos del equipo sin tener cuenta.',
    )
    expect(findButton(wrapper, 'Activar calendario')).toBeUndefined()

    // Straight to the API, as the captain, and never through the outbox.
    expect(sent(fetchMock)).toHaveLength(1)
    expect(sent(fetchMock)[0]![1]?.method).toBe('PUT')
    expect(
      sentHeaders(fetchMock, fetchMock.mock.calls.indexOf(sent(fetchMock)[0]!)).Authorization,
    ).toBe('Bearer 1|abc')
    expect(pendingCount.value).toBe(0)
    // And it is still there the next time, signal or not.
    await expect(readCache<Team>(teamCacheKey(7))).resolves.toMatchObject({ data: withCalendar })
  })

  it('leaves the app by links that don’t say where they came from', async () => {
    asCaptain(withCalendar)
    const { wrapper } = await open()
    await vi.waitFor(() => expect(card(wrapper).findAll('a')).toHaveLength(2))

    for (const link of card(wrapper).findAll('a')) {
      expect(link.attributes('rel')).toBe('noreferrer')
      expect(link.classes()).toContain('button')
    }
  })

  it('shows a calendar that is on to the team’s players, who can’t turn it off', async () => {
    const fetchMock = asPlayer(withCalendar)
    const { wrapper } = await open()

    await vi.waitFor(() => expect(card(wrapper).findAll('a')).toHaveLength(2))
    expect(links(wrapper)['Agregar a mi calendario']).toBe(FEED.replace(/^https?:/, 'webcal:'))
    expect(findButton(wrapper, 'Copiar enlace')).toBeDefined()
    expect(findButton(wrapper, 'Desactivar calendario')).toBeUndefined()
    expect(card(wrapper).text()).not.toContain('Necesitas conexión')
    expect(sent(fetchMock)).toHaveLength(0)
  })

  it('tells a player whose team has none who can turn it on', async () => {
    asPlayer(withoutCalendar)
    const { wrapper } = await open()
    await shown(wrapper)

    expect(card(wrapper).text()).toContain(
      'El capitán puede activar el calendario del equipo para que tengas sus partidos en el calendario de tu teléfono.',
    )
    expect(card(wrapper).findAll('button')).toHaveLength(0)
    expect(card(wrapper).findAll('a')).toHaveLength(0)
  })

  it('is not there for someone who is not on the team', async () => {
    // Even if this device kept the address from when they were.
    asPlayer(withCalendar, [betoOnRex])
    const { wrapper } = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Jugadores'))
    await settle()

    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain(TOKEN)
  })

  it('asks before turning it off, and says what happens to those who added it', async () => {
    const fetchMock = asCaptain(withCalendar)
    const { wrapper } = await open()

    await press(wrapper, 'Desactivar calendario')

    expect(card(wrapper).get('.confirm').text()).toContain(
      '¿Desactivar el calendario? Dejará de actualizarse para todos los que lo agregaron. Si lo activas después, tendrá un enlace distinto.',
    )
    expect(sent(fetchMock)).toHaveLength(0)

    await press(wrapper, 'Cancelar')

    expect(card(wrapper).find('.confirm').exists()).toBe(false)
    expect(findButton(wrapper, 'Desactivar calendario')).toBeDefined()
    expect(card(wrapper).findAll('a')).toHaveLength(2)
    expect(sent(fetchMock)).toHaveLength(0)
  })

  it('turns it off at the API, and its address is gone from the screen', async () => {
    const fetchMock = asCaptain(withCalendar)
    const { wrapper } = await open()

    await press(wrapper, 'Desactivar calendario')
    await press(wrapper, 'Sí, desactivar')

    await vi.waitFor(() => expect(findButton(wrapper, 'Activar calendario')).toBeDefined())
    expect(card(wrapper).get('.alert--success').text()).toBe(
      'Calendario desactivado. Su enlace dejó de funcionar.',
    )
    expect(card(wrapper).findAll('a')).toHaveLength(0)
    expect(wrapper.text()).not.toContain(TOKEN)
    expect(sent(fetchMock).map(([, init]) => init?.method)).toEqual(['DELETE'])
    await expect(readCache<Team>(teamCacheKey(7))).resolves.toMatchObject({ data: withoutCalendar })
  })

  it('says why when the API refuses, and changes nothing', async () => {
    const message = 'Solo el capitán puede activar o desactivar el calendario del equipo.'
    asCaptain(withoutCalendar, {
      [ADDRESS]: () => jsonResponse(403, { success: false, message }),
    })
    const { wrapper } = await open()

    await press(wrapper, 'Activar calendario')

    await vi.waitFor(() => expect(card(wrapper).find('.alert--error').exists()).toBe(true))
    expect(card(wrapper).get('.alert--error').text()).toBe(message)
    expect(findButton(wrapper, 'Activar calendario')).toBeDefined()
    expect(card(wrapper).findAll('a')).toHaveLength(0)
  })

  it('asks to sign in again when the session ended somewhere else', async () => {
    asCaptain(withoutCalendar, {
      [ADDRESS]: () => jsonResponse(401, { message: 'Unauthenticated.' }),
    })
    const { wrapper, auth, router } = await open()

    await press(wrapper, 'Activar calendario')

    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(auth.sessionExpired).toBe(true)
  })

  it('needs a connection to turn it on, and leaves nothing waiting without one', async () => {
    asCaptain()
    const { wrapper } = await open()
    await shown(wrapper)
    setDeviceOnline(false)
    const fetchMock = failingFetch()
    reportNetworkFailure()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain('Necesitas conexión para activar el calendario.'),
    )
    expect(findButton(wrapper, 'Activar calendario')!.attributes('disabled')).toBeDefined()
    await press(wrapper, 'Activar calendario')
    await settle()

    expect(card(wrapper).find('.alert--error').exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(pendingCount.value).toBe(0)
  })

  it('needs a connection to turn it off, and still shows how to add it without one', async () => {
    asCaptain(withCalendar)
    const { wrapper } = await open()
    await press(wrapper, 'Desactivar calendario')
    setDeviceOnline(false)
    const fetchMock = failingFetch()
    reportNetworkFailure()

    // The signal went with the question already on screen.
    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain('Necesitas conexión para desactivar el calendario.'),
    )
    expect(findButton(wrapper, 'Sí, desactivar')!.attributes('disabled')).toBeDefined()
    await press(wrapper, 'Sí, desactivar')
    await press(wrapper, 'Cancelar')

    await vi.waitFor(() =>
      expect(findButton(wrapper, 'Desactivar calendario')!.attributes('disabled')).toBeDefined(),
    )
    expect(card(wrapper).findAll('a')).toHaveLength(2)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('copies the address a calendar reads, the https one', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    asPlayer(withCalendar)
    const { wrapper } = await open()

    await press(wrapper, 'Copiar enlace')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--success').text()).toBe('Enlace copiado.'),
    )
    expect(writeText).toHaveBeenCalledWith(FEED)
  })

  it('says how to copy it by hand where the browser won’t', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('No', 'NotAllowedError'))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    asPlayer(withCalendar)
    const { wrapper } = await open()

    await press(wrapper, 'Copiar enlace')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--warning').text()).toBe(
        'No se pudo copiar. Mantén presionado el enlace para copiarlo.',
      ),
    )
  })
})
