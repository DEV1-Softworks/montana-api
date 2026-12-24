import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ana,
  aperturaWithoutLimit,
  fakeApi,
  ligaNorte,
  ok,
  rexHalcones,
  teamRex,
  torneoApertura,
} from '@/__tests__/api'
import { deferred, mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, setDeviceOnline, settle } from '@/__tests__/helpers'
import type { Tournament } from '@/api/leagues'
import type { Team } from '@/api/teams'
import { readCache, writeCache } from '@/lib/cache'
import { reportNetworkFailure } from '@/lib/connectivity'
import { flush, pendingCount } from '@/lib/outbox'

const PATH = '/leagues/3/tournaments/11'
const halcones = { ...teamRex, id: 8, team_name: 'Halcones', foundation_date: '2024-02-01' }

type Answers = Parameters<typeof fakeApi>[0]

/** Apertura 2027, with Team Rex in it, as anyone sees it. */
function apertura(answers: Answers = {}) {
  return fakeApi({
    '/leagues': () => ok([ligaNorte]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/teams': (init) =>
      init.method === 'POST' ? jsonResponse(200, { success: true }) : ok([teamRex]),
    ...answers,
  })
}

/** The same, with Ana responsible for the league. */
function anaManages(answers: Answers = {}) {
  return apertura({
    '/leagues': () => ok([{ ...ligaNorte, responsible_user_id: ana.id }]),
    ...answers,
  })
}

const open = async () => (await mountApp(PATH, { token: '1|abc' })).wrapper

function teamNames(wrapper: VueWrapper) {
  return wrapper.findAll('[aria-labelledby="teams-title"] .team__name').map((name) => name.text())
}

function findButton(wrapper: VueWrapper, text: string) {
  return wrapper
    .findAll('button')
    .find((candidate) => candidate.text() === text || candidate.attributes('aria-label') === text)
}

async function press(wrapper: VueWrapper, text: string) {
  await vi.waitFor(() => expect(findButton(wrapper, text), text).toBeDefined())
  await findButton(wrapper, text)!.trigger('click')
}

async function searchFor(wrapper: VueWrapper, email: string) {
  await vi.waitFor(() => expect(wrapper.find('form').exists()).toBe(true))
  await wrapper.get('input[type="email"]').setValue(email)
  await wrapper.get('form').trigger('submit')
}

function calls(fetchMock: ReturnType<typeof fakeApi>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith(path) && init?.method === method,
  )
}

describe('TournamentView', () => {
  it('shows the tournament and its teams to anyone, with nothing to change', async () => {
    const fetchMock = apertura()
    const wrapper = await open()

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Team Rex']))
    expect(wrapper.get('h1').text()).toBe('Apertura 2027')
    expect(wrapper.text()).toContain('Torneo de 8 jornadas.')
    expect(wrapper.text()).toContain('Inicio: 16 de enero de 2027')
    expect(wrapper.text()).toContain('Todos contra todos, una vuelta')
    expect(wrapper.text()).toContain('1 equipo')
    expect(wrapper.text()).not.toContain('1 equipos')
    expect(wrapper.get('a[target="_blank"]').attributes('href')).toBe(torneoApertura.rules_url)
    expect(wrapper.get('.back-link').text()).toBe('‹ Liga Norte')
    expect(wrapper.get('.back-link').attributes('href')).toBe('/leagues/3')

    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/user'))).toBe(true),
    )
    await settle()
    expect(findButton(wrapper, 'Quitar a Team Rex')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Agregar equipo')
  })

  it('leaves out the start date and format when it has neither', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, start_date: null, format: null }]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Team Rex']))
    expect(wrapper.text()).not.toContain('Inicio:')
    expect(wrapper.text()).not.toContain('Todos contra todos')
  })

  it('says when it has no teams yet', async () => {
    apertura({ '/tournaments/11/teams': () => ok([]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este torneo todavía no tiene equipos.'),
    )
  })

  it('says why when the teams cannot be loaded and none are saved', async () => {
    apertura({ '/tournaments/11/teams': () => jsonResponse(500, {}) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('[aria-labelledby="teams-title"] [role="alert"]').text()).toContain(
        'Montana tiene un problema temporal.',
      ),
    )
  })

  it.each<[string, Answers]>([
    ['the tournament is not in its league', { '/leagues/3/tournaments': () => ok([]) }],
    [
      'the league was deleted',
      { '/leagues': () => ok([]), '/leagues/3/tournaments': () => jsonResponse(404, {}) },
    ],
  ])('says it was not found when %s', async (_case, answers) => {
    apertura(answers)
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este torneo.'))
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.find('[aria-labelledby="teams-title"]').exists()).toBe(false)
  })

  it('keeps showing the saved teams without signal', async () => {
    await writeCache('leagues', [ligaNorte])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-teams:11', [halcones, teamRex])
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Halcones', 'Team Rex']))
    expect(wrapper.text()).toContain('2 equipos')
  })
})

describe('TournamentView, adding teams', () => {
  it('finds a captain’s teams by email and adds the one chosen', async () => {
    const fetchMock = anaManages({ '/teams/lookup': () => ok([halcones, teamRex]) })
    const wrapper = await open()

    await searchFor(wrapper, ' beto@example.com ')

    await vi.waitFor(() => expect(wrapper.text()).toContain('Fundado el 1 de febrero de 2024'))
    expect(JSON.parse(String(calls(fetchMock, 'POST', '/teams/lookup')[0]![1]?.body))).toEqual({
      email: 'beto@example.com',
    })
    // Team Rex is already in.
    expect(findButton(wrapper, 'Agregar a Team Rex')).toBeUndefined()
    expect(wrapper.get('[aria-label="Equipos encontrados"]').text()).toContain('En el torneo')

    await press(wrapper, 'Agregar a Halcones')

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Halcones', 'Team Rex']))
    expect(wrapper.text()).toContain('Agregaste a Halcones al torneo.')
    expect(findButton(wrapper, 'Agregar a Halcones')).toBeUndefined()
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'POST', '/tournaments/11/teams')).toHaveLength(1),
    )
    const [, init] = calls(fetchMock, 'POST', '/tournaments/11/teams')[0]!
    expect(JSON.parse(String(init?.body))).toEqual({ team_id: 8 })
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    await vi.waitFor(async () =>
      expect((await readCache('tournament-teams:11'))?.data).toEqual([
        // It got in without a group.
        { ...halcones, group_number: null },
        teamRex,
      ]),
    )
  })

  it('adds a team found before the signal dropped once it returns', async () => {
    anaManages({ '/teams/lookup': () => ok([halcones]) })
    const wrapper = await open()
    await searchFor(wrapper, 'beto@example.com')
    await vi.waitFor(() => expect(findButton(wrapper, 'Agregar a Halcones')).toBeDefined())
    failingFetch()

    await press(wrapper, 'Agregar a Halcones')

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Halcones', 'Team Rex']))
    expect(wrapper.get('[aria-labelledby="teams-title"]').text()).toContain('Por enviar')
    expect(pendingCount.value).toBe(1)

    const fetchMock = anaManages()
    await flush()

    expect(calls(fetchMock, 'POST', '/tournaments/11/teams')).toHaveLength(1)
    await vi.waitFor(() =>
      expect(wrapper.get('[aria-labelledby="teams-title"]').text()).not.toContain('Por enviar'),
    )
    expect(teamNames(wrapper)).toEqual(['Halcones', 'Team Rex'])
  })

  it('takes the team back out and explains why when the API refuses', async () => {
    anaManages({
      '/teams/lookup': () => ok([halcones]),
      '/tournaments/11/teams': (init) =>
        init.method === 'POST'
          ? jsonResponse(400, { success: false, error: { team_id: ['Ese equipo ya no existe.'] } })
          : ok([teamRex]),
    })
    const wrapper = await open()
    await searchFor(wrapper, 'beto@example.com')

    await press(wrapper, 'Agregar a Halcones')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'No se pudo guardar «Agregar a Halcones al torneo Apertura 2027»: Ese equipo ya no existe.',
      ),
    )
    expect(teamNames(wrapper)).toEqual(['Team Rex'])
    expect(wrapper.text()).not.toContain('Agregaste a')
  })

  it.each<[string, () => Response, string]>([
    [
      'nobody has the email',
      () => jsonResponse(404, { success: false }),
      'No encontramos a nadie con ese correo.',
    ],
    ['they captain no team', () => ok([]), 'Esa persona no es capitán de ningún equipo.'],
    [
      'the API does not take the email',
      () =>
        jsonResponse(400, {
          success: false,
          error: { email: ['Escribe un correo electrónico válido.'] },
        }),
      'Escribe un correo electrónico válido.',
    ],
    [
      'there were too many searches',
      () => jsonResponse(429, { success: false }),
      'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
    ],
  ])('explains when %s', async (_case, answer, message) => {
    anaManages({ '/teams/lookup': answer })
    const wrapper = await open()

    await searchFor(wrapper, 'beto@example.com')
    await vi.waitFor(() => expect(wrapper.text()).toContain(message))

    // Typing again clears it.
    await wrapper.get('input[type="email"]').setValue('otro@example.com')
    expect(wrapper.text()).not.toContain(message)
  })

  it('asks for an email before searching', async () => {
    const fetchMock = anaManages()
    const wrapper = await open()

    await searchFor(wrapper, 'beto')

    expect(wrapper.text()).toContain('Escribe el correo del capitán.')
    expect(calls(fetchMock, 'POST', '/teams/lookup')).toHaveLength(0)
  })

  it('asks to sign in again when the session ended', async () => {
    anaManages({ '/teams/lookup': () => jsonResponse(401, {}) })
    const { wrapper, auth } = await mountApp(PATH, { token: '1|abc' })

    await searchFor(wrapper, 'beto@example.com')

    await vi.waitFor(() => expect(auth.sessionExpired).toBe(true))
  })
})

describe('TournamentView, removing teams', () => {
  it('asks first, and can be cancelled', async () => {
    const fetchMock = anaManages()
    const wrapper = await open()

    await press(wrapper, 'Quitar a Team Rex')
    expect(wrapper.text()).toContain('¿Quitar a Team Rex del torneo?')
    await press(wrapper, 'Cancelar')

    expect(wrapper.text()).not.toContain('¿Quitar')
    expect(teamNames(wrapper)).toEqual(['Team Rex'])
    expect(calls(fetchMock, 'DELETE', '/tournaments/11/teams/7')).toHaveLength(0)
  })

  it('removes the team once confirmed', async () => {
    const fetchMock = anaManages()
    const wrapper = await open()

    await press(wrapper, 'Quitar a Team Rex')
    await press(wrapper, 'Sí, quitar')

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual([]))
    expect(wrapper.text()).toContain('Quitaste a Team Rex del torneo.')
    expect(wrapper.text()).toContain('Este torneo todavía no tiene equipos.')
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'DELETE', '/tournaments/11/teams/7')).toHaveLength(1),
    )
    await vi.waitFor(async () => expect((await readCache('tournament-teams:11'))?.data).toEqual([]))
  })
})

describe('TournamentView, fixtures', () => {
  const link = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="fixtures-title"] a')

  it('says there are none yet, and lets only the responsible user create them', async () => {
    apertura()
    const visitor = await open()
    await vi.waitFor(() =>
      expect(visitor.text()).toContain('Este torneo todavía no tiene partidos.'),
    )
    await settle()
    expect(link(visitor).exists()).toBe(false)

    anaManages()
    const wrapper = await open()
    await vi.waitFor(() => expect(link(wrapper).text()).toBe('Crear partidos'))
    expect(link(wrapper).attributes('href')).toBe('/leagues/3/tournaments/11/fixtures')
  })

  it('opens them for anyone, and leaves the teams as they are', async () => {
    apertura({ '/tournaments/11/fixtures': () => ok([rexHalcones]) })
    const visitor = await open()
    await vi.waitFor(() => expect(link(visitor).text()).toBe('Ver partidos'))
    expect(visitor.text()).not.toContain('elimina antes los partidos')

    anaManages({ '/tournaments/11/fixtures': () => ok([rexHalcones]) })
    const wrapper = await open()
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Para agregar o quitar equipos, elimina antes los partidos.',
      ),
    )
    expect(teamNames(wrapper)).toEqual(['Team Rex'])
    expect(findButton(wrapper, 'Quitar a Team Rex')).toBeUndefined()
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('opens the standings, and says the teams are final once there are results', async () => {
    anaManages({
      '/tournaments/11/fixtures': () => ok([{ ...rexHalcones, home_score: 2, away_score: 1 }]),
    })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Ya hay resultados, así que los equipos no se pueden cambiar.',
      ),
    )
    const standings = wrapper
      .findAll('[aria-labelledby="fixtures-title"] a')
      .find((each) => each.text() === 'Tabla de posiciones')
    expect(standings?.attributes('href')).toBe('/leagues/3/tournaments/11/standings')
    const lists = wrapper
      .findAll('[aria-labelledby="fixtures-title"] a')
      .find((each) => each.text() === 'Goleadores y tarjetas')
    expect(lists?.attributes('href')).toBe('/leagues/3/tournaments/11/stats')
  })

  it('names the champion once the final has a result', async () => {
    const final = { ...rexHalcones, stage: 5, bracket_position: 1, home_score: 0, away_score: 1 }
    apertura({ '/tournaments/11/fixtures': () => ok([final]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Campeón: Halcones'))
  })

  it('says why when they cannot be loaded and none are saved', async () => {
    apertura({ '/tournaments/11/fixtures': () => jsonResponse(500, {}) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('[aria-labelledby="fixtures-title"] [role="alert"]').text()).toContain(
        'Montana tiene un problema temporal.',
      ),
    )
  })
})

describe('TournamentView, sports', () => {
  const americano = { ...halcones, id: 9, team_name: 'Gladiadores', sport: 2 }

  it('shows the tournament’s sport', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.get('.intro').text()).toContain('Fútbol americano'))
  })

  it('says what suspends a player in a soccer tournament', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('.intro').text()).toContain(
        'Suspensiones: un partido por expulsión, y uno cada 5 amarillas acumuladas.',
      ),
    )
  })

  it('says so when its yellow cards never add up to a suspension', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, yellow_card_limit: null }]),
    })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('.intro').text()).toContain(
        'Suspensiones: un partido por expulsión. Las amarillas no se acumulan.',
      ),
    )
  })

  it('says nothing of suspensions in American football', async () => {
    apertura({
      '/leagues/3/tournaments': () =>
        ok([{ ...torneoApertura, sport: 2, yellow_card_limit: null }]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.get('.intro').text()).toContain('Fútbol americano'))
    await settle()
    expect(wrapper.text()).not.toContain('Suspensiones')
    expect(wrapper.text()).not.toContain('amarillas')
  })

  it('says nothing of them for a tournament saved before the API told its limit', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([aperturaWithoutLimit]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.get('.intro').text()).toContain('Fútbol soccer'))
    expect(wrapper.text()).not.toContain('Suspensiones')
  })

  it('only offers to add the teams that play it', async () => {
    const fetchMock = anaManages({ '/teams/lookup': () => ok([americano, halcones]) })
    const wrapper = await open()

    await searchFor(wrapper, 'beto@example.com')

    const found = () => wrapper.get('[aria-label="Equipos encontrados"]')
    await vi.waitFor(() => expect(found().text()).toContain('Gladiadores'))
    expect(found().text()).toContain('Fútbol americano')
    expect(found().text()).toContain('Juega otro deporte')
    expect(findButton(wrapper, 'Agregar a Gladiadores')).toBeUndefined()
    expect(findButton(wrapper, 'Agregar a Halcones')).toBeDefined()
    expect(calls(fetchMock, 'POST', '/tournaments/11/teams')).toHaveLength(0)
  })

  it('offers the other ones in a tournament of their sport', async () => {
    anaManages({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]),
      '/tournaments/11/teams': () => ok([]),
      '/teams/lookup': () => ok([americano, halcones]),
    })
    const wrapper = await open()

    await searchFor(wrapper, 'beto@example.com')

    await vi.waitFor(() => expect(findButton(wrapper, 'Agregar a Gladiadores')).toBeDefined())
    expect(findButton(wrapper, 'Agregar a Halcones')).toBeUndefined()
  })
})

describe('TournamentView, the suspended players on the public link', () => {
  const TOKEN = 'k3x9v2m7q1w8e5r4t6y0u3i9o2p5a7s1'
  const SHOWN = 'De los jugadores solo muestra el nombre de quienes están suspendidos.'
  const HIDDEN = 'No muestra a los jugadores, tampoco a quienes están suspendidos.'
  const ADDRESS = '/tournaments/11/public-suspensions'
  const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="public-link-title"]')
  const box = (wrapper: VueWrapper) =>
    card(wrapper).find<HTMLInputElement>('input[type="checkbox"]')
  const taken = { [ADDRESS]: () => jsonResponse(200, { success: true }) }
  const saved = async () =>
    (await readCache<Tournament[]>('league-tournaments:3'))?.data[0]?.public_suspensions

  it('lets the responsible user say whether the link names them, before there is one', async () => {
    const fetchMock = anaManages(taken)
    const wrapper = await open()

    await vi.waitFor(() => expect(box(wrapper).exists()).toBe(true))
    expect(card(wrapper).get('label').text()).toBe('Mostrar en el enlace quiénes están suspendidos')
    expect(box(wrapper).element.checked).toBe(true)
    expect(card(wrapper).text()).toContain(SHOWN)

    await box(wrapper).setValue(false)

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(HIDDEN))
    expect(card(wrapper).text()).not.toContain(SHOWN)
    expect(box(wrapper).element.checked).toBe(false)
    await vi.waitFor(() => expect(calls(fetchMock, 'DELETE', ADDRESS)).toHaveLength(1))
    // It made no link: that is still up to them.
    expect(calls(fetchMock, 'PUT', '/tournaments/11/public-link')).toHaveLength(0)
    expect(findButton(wrapper, 'Crear enlace público')).toBeDefined()
    await vi.waitFor(async () => expect(await saved()).toBe(false))
    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
  })

  it('has the link name them again', async () => {
    const fetchMock = anaManages({
      '/leagues/3/tournaments': () =>
        ok([{ ...torneoApertura, public_token: TOKEN, public_suspensions: false }]),
      ...taken,
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(box(wrapper).exists()).toBe(true))
    expect(box(wrapper).element.checked).toBe(false)
    expect(card(wrapper).text()).toContain(HIDDEN)
    // The link is there all the same, with what it has always offered.
    expect(card(wrapper).get('a').attributes('href')).toBe(`/t/${TOKEN}`)

    await box(wrapper).setValue(true)

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(SHOWN))
    await vi.waitFor(() => expect(calls(fetchMock, 'PUT', ADDRESS)).toHaveLength(1))
    expect(calls(fetchMock, 'DELETE', ADDRESS)).toHaveLength(0)
    expect(card(wrapper).get('a').attributes('href')).toBe(`/t/${TOKEN}`)
    await vi.waitFor(async () => expect(await saved()).toBe(true))
  })

  it('takes the change without signal, and sends it once there is some', async () => {
    anaManages()
    const wrapper = await open()
    await vi.waitFor(() => expect(box(wrapper).exists()).toBe(true))
    setDeviceOnline(false)
    failingFetch()

    await box(wrapper).setValue(false)

    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Por enviar'))
    expect(card(wrapper).text()).toContain(HIDDEN)
    expect(box(wrapper).element.checked).toBe(false)
    expect(pendingCount.value).toBe(1)

    setDeviceOnline(true)
    const fetchMock = anaManages(taken)
    await flush()

    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
    expect(calls(fetchMock, 'DELETE', ADDRESS)).toHaveLength(1)
    expect(card(wrapper).text()).toContain(HIDDEN)
    expect(box(wrapper).element.checked).toBe(false)
  })

  it('tells others what the link shows, and leaves the choice to the responsible user', async () => {
    apertura({
      '/leagues/3/tournaments': () =>
        ok([{ ...torneoApertura, public_token: TOKEN, public_suspensions: false }]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))
    expect(card(wrapper).text()).toContain(HIDDEN)
    expect(box(wrapper).exists()).toBe(false)
  })

  it('is not asked in American football, which has nobody to name', async () => {
    anaManages({
      '/leagues/3/tournaments': () =>
        ok([{ ...torneoApertura, sport: 2, yellow_card_limit: null, public_suspensions: false }]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(findButton(wrapper, 'Crear enlace público')).toBeDefined())
    expect(box(wrapper).exists()).toBe(false)
    expect(card(wrapper).text()).toContain('No muestra a los jugadores.')
    expect(card(wrapper).text()).not.toContain('suspendidos')
  })
})

describe('TournamentView, public link', () => {
  const TOKEN = 'k3x9v2m7q1w8e5r4t6y0u3i9o2p5a7s1'
  const LINK = `${window.location.origin}/t/${TOKEN}`
  const shared: Tournament = { ...torneoApertura, public_token: TOKEN }
  const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="public-link-title"]')
  const sharedWith = { '/leagues/3/tournaments': () => ok([shared]) }
  /** The API as it answers a share and a link turned off. */
  const linkApi = {
    '/tournaments/11/public-link': (init: RequestInit) =>
      init.method === 'PUT'
        ? jsonResponse(200, { success: true, data: shared })
        : jsonResponse(200, { success: true }),
  }

  /** What the phone's clipboard and share sheet were given. */
  function phone({ share, copies = true }: { share?: () => Promise<void>; copies?: boolean } = {}) {
    const writeText = vi.fn(() => (copies ? Promise.resolve() : Promise.reject(new Error('no'))))
    const shareSheet = share ? vi.fn(share) : undefined

    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareSheet })

    return { writeText, shareSheet }
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard')
    Reflect.deleteProperty(navigator, 'share')
  })

  it('is not there for others while the tournament is not shared', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Team Rex']))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
  })

  it('says what the link shows of the players, in each sport', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...shared, sport: 2, yellow_card_limit: null }]),
    })
    const football = await open()

    await vi.waitFor(() => expect(card(football).exists()).toBe(true))
    expect(card(football).text()).toContain('No muestra a los jugadores.')
    expect(card(football).text()).not.toContain('suspendidos')
    football.unmount()

    // Before it is shared too, so its responsible user knows what they share.
    anaManages()
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))
    expect(card(wrapper).text()).toContain('Crea un enlace')
    expect(card(wrapper).text()).toContain(
      'De los jugadores solo muestra el nombre de quienes están suspendidos.',
    )
  })

  it('lets anyone pass on the link of a shared tournament, and only that', async () => {
    const { writeText } = phone()
    apertura(sharedWith)
    const wrapper = await open()

    await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))
    expect(card(wrapper).get('a').text()).toBe(LINK)
    expect(card(wrapper).get('a').attributes('href')).toBe(`/t/${TOKEN}`)
    // Soccer has cards: the link names who is suspended, and says so.
    expect(card(wrapper).text()).toContain(
      'De los jugadores solo muestra el nombre de quienes están suspendidos.',
    )
    expect(card(wrapper).text()).not.toContain('No muestra a los jugadores.')
    expect(
      card(wrapper)
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual(['Copiar enlace'])

    await press(wrapper, 'Copiar enlace')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Enlace copiado.'))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(LINK)
  })

  it('says how to copy the link by hand when the browser will not', async () => {
    phone({ copies: false })
    apertura(sharedWith)
    const wrapper = await open()

    await press(wrapper, 'Copiar enlace')

    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--warning').text()).toBe(
        'No se pudo copiar. Mantén presionado el enlace para copiarlo.',
      ),
    )
  })

  it('offers the phone’s own way to share, where there is one', async () => {
    const { shareSheet, writeText } = phone({ share: () => Promise.resolve() })
    apertura(sharedWith)
    const wrapper = await open()

    await press(wrapper, 'Compartir')

    expect(shareSheet).toHaveBeenCalledExactlyOnceWith({ title: 'Apertura 2027', url: LINK })
    expect(findButton(wrapper, 'Copiar enlace')).toBeDefined()
    await settle()
    expect(writeText).not.toHaveBeenCalled()
    expect(card(wrapper).find('.alert').exists()).toBe(false)
  })

  it('says nothing when the share sheet is closed without sending', async () => {
    const { writeText } = phone({
      share: () => Promise.reject(new DOMException('Cancelled', 'AbortError')),
    })
    apertura(sharedWith)
    const wrapper = await open()

    await press(wrapper, 'Compartir')
    await settle()

    expect(writeText).not.toHaveBeenCalled()
    expect(card(wrapper).find('.alert').exists()).toBe(false)
  })

  it('copies the link when the share sheet fails', async () => {
    const { writeText } = phone({ share: () => Promise.reject(new Error('not allowed')) })
    apertura(sharedWith)
    const wrapper = await open()

    await press(wrapper, 'Compartir')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Enlace copiado.'))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(LINK)
  })

  it('lets the responsible user create the link', async () => {
    const fetchMock = anaManages(linkApi)
    const wrapper = await open()

    await vi.waitFor(() => expect(card(wrapper).exists()).toBe(true))
    expect(card(wrapper).text()).toContain('Crea un enlace para que cualquiera vea')
    expect(card(wrapper).find('a').exists()).toBe(false)

    await press(wrapper, 'Crear enlace público')

    await vi.waitFor(() => expect(card(wrapper).find('a').exists()).toBe(true))
    expect(card(wrapper).get('a').text()).toBe(LINK)
    expect(calls(fetchMock, 'PUT', '/tournaments/11/public-link')).toHaveLength(1)
    expect(findButton(wrapper, 'Crear enlace público')).toBeUndefined()
    expect(findButton(wrapper, 'Desactivar enlace')).toBeDefined()
    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
    // Saved too, so it is still there without signal.
    await vi.waitFor(async () =>
      expect((await readCache<Tournament[]>('league-tournaments:3'))?.data[0]?.public_token).toBe(
        TOKEN,
      ),
    )
  })

  it('creates the link asked for without signal once it returns', async () => {
    anaManages()
    const wrapper = await open()
    await vi.waitFor(() => expect(findButton(wrapper, 'Crear enlace público')).toBeDefined())
    setDeviceOnline(false)
    failingFetch()

    await press(wrapper, 'Crear enlace público')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Por enviar'))
    await vi.waitFor(() =>
      expect(card(wrapper).get('.alert--info').text()).toBe(
        'Sin señal: el enlace se creará en cuanto vuelva la conexión.',
      ),
    )
    expect(findButton(wrapper, 'Crear enlace público')).toBeUndefined()
    expect(pendingCount.value).toBe(1)

    setDeviceOnline(true)
    anaManages(linkApi)
    await flush()

    await vi.waitFor(() => expect(card(wrapper).find('a').exists()).toBe(true))
    expect(card(wrapper).get('a').text()).toBe(LINK)
    expect(card(wrapper).text()).not.toContain('Por enviar')
  })

  it('asks before turning the link off, and can be cancelled', async () => {
    const fetchMock = anaManages({ ...sharedWith, ...linkApi })
    const wrapper = await open()

    await press(wrapper, 'Desactivar enlace')
    expect(card(wrapper).text()).toContain('Dejará de funcionar para todos los que lo tienen.')
    await press(wrapper, 'Cancelar')

    expect(card(wrapper).text()).not.toContain('Dejará de funcionar')
    expect(card(wrapper).get('a').text()).toBe(LINK)
    expect(calls(fetchMock, 'DELETE', '/tournaments/11/public-link')).toHaveLength(0)
  })

  it('turns the link off once confirmed', async () => {
    const fetchMock = anaManages({ ...sharedWith, ...linkApi })
    const wrapper = await open()

    await press(wrapper, 'Desactivar enlace')
    await press(wrapper, 'Sí, desactivar')

    await vi.waitFor(() => expect(findButton(wrapper, 'Crear enlace público')).toBeDefined())
    expect(card(wrapper).find('a').exists()).toBe(false)
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'DELETE', '/tournaments/11/public-link')).toHaveLength(1),
    )
    await vi.waitFor(async () =>
      expect(
        (await readCache<Tournament[]>('league-tournaments:3'))?.data[0]?.public_token,
      ).toBeNull(),
    )
    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
  })
})

describe('TournamentView, branches', () => {
  const femenil = { ...halcones, id: 9, team_name: 'Gacelas', branch: 2 }
  const sinRama = { ...halcones, id: 10, team_name: 'Veteranos', branch: null }

  it('shows the tournament’s branch, and none for one that never chose it', async () => {
    apertura()
    const wrapper = await open()
    await vi.waitFor(() => expect(wrapper.get('.intro').text()).toContain('Rama varonil'))

    apertura({ '/leagues/3/tournaments': () => ok([{ ...torneoApertura, branch: null }]) })
    const old = await open()
    await vi.waitFor(() => expect(old.get('.intro').text()).toContain('Fútbol soccer'))
    expect(old.text()).not.toContain('Rama')
  })

  it('only offers to add the teams of its branch, and the ones that never chose theirs', async () => {
    const fetchMock = anaManages({ '/teams/lookup': () => ok([femenil, halcones, sinRama]) })
    const wrapper = await open()

    await searchFor(wrapper, 'beto@example.com')

    const found = () => wrapper.get('[aria-label="Equipos encontrados"]')
    await vi.waitFor(() => expect(found().text()).toContain('Gacelas'))
    expect(found().text()).toContain('Rama femenil')
    expect(found().text()).toContain('Es de otra rama')
    expect(findButton(wrapper, 'Agregar a Gacelas')).toBeUndefined()
    expect(findButton(wrapper, 'Agregar a Halcones')).toBeDefined()
    expect(findButton(wrapper, 'Agregar a Veteranos')).toBeDefined()
    expect(calls(fetchMock, 'POST', '/tournaments/11/teams')).toHaveLength(0)
  })

  it('offers every team of its sport while it has no branch', async () => {
    anaManages({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, branch: null }]),
      '/teams/lookup': () => ok([femenil, halcones]),
    })
    const wrapper = await open()

    await searchFor(wrapper, 'beto@example.com')

    await vi.waitFor(() => expect(findButton(wrapper, 'Agregar a Gacelas')).toBeDefined())
    expect(findButton(wrapper, 'Agregar a Halcones')).toBeDefined()
    expect(wrapper.text()).not.toContain('Es de otra rama')
  })
})

describe('TournamentView, groups', () => {
  const enGrupos = { ...torneoApertura, group_count: 2 }
  const lobos = { ...halcones, id: 9, team_name: 'Lobos' }
  const osos = { ...halcones, id: 10, team_name: 'Osos' }
  const DRAWN = 'Grupos sorteados. Puedes mover equipos si hace falta.'
  const WAITING = 'Hay cambios por enviar. Podrás sortear en cuanto se envíen.'

  const inGroups = (...groups: (number | null)[]): Team[] =>
    [halcones, lobos, osos, teamRex].map((team, index) => ({
      ...team,
      group_number: groups[index] ?? null,
    }))

  /**
   * A tournament of two groups, as Ana, responsible for its league, sees
   * it: the API draws the teams in turn, A, B, A, B, and moves the one asked.
   */
  function twoGroups(initial: Team[], answers: Answers = {}) {
    let teams = initial
    const move = (teamId: number) => (init: RequestInit) => {
      const { group_number: group } = JSON.parse(String(init.body))
      teams = teams.map((team) => (team.id === teamId ? { ...team, group_number: group } : team))

      return jsonResponse(200, {
        success: true,
        message: 'Equipo cambiado de grupo correctamente.',
      })
    }

    return anaManages({
      '/leagues/3/tournaments': () => ok([enGrupos]),
      '/tournaments/11/teams': () => ok(teams),
      '/tournaments/11/groups': () => {
        teams = teams.map((team, index) => ({ ...team, group_number: (index % 2) + 1 }))

        return jsonResponse(200, {
          success: true,
          message: 'Grupos sorteados correctamente.',
          data: teams,
        })
      },
      '/tournaments/11/teams/7/group': move(7),
      '/tournaments/11/teams/8/group': move(8),
      ...answers,
    })
  }

  const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="groups-title"]')

  /** Each group on screen, as "Grupo A 2 equipos", with its teams. */
  function shownGroups(wrapper: VueWrapper) {
    return card(wrapper)
      .findAll('section.group')
      .map((group) => [
        group.get('h3').text().replace(/\s+/g, ' '),
        group.findAll('.team__who > span:first-child').map((name) => name.text()),
      ])
  }

  const groupOf = (wrapper: VueWrapper, team: string) =>
    card(wrapper).find(`select[aria-label="Grupo de ${team}"]`)

  async function cardShown(wrapper: VueWrapper, groups = 2) {
    await vi.waitFor(() => expect(shownGroups(wrapper).length).toBeGreaterThanOrEqual(groups))
  }

  it('has none to show in a tournament of one group', async () => {
    anaManages()
    const wrapper = await open()

    await vi.waitFor(() => expect(teamNames(wrapper)).toEqual(['Team Rex']))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
    expect(wrapper.get('.intro').text()).not.toContain('grupo')
  })

  it('shows each group’s teams to anyone, with nothing to change', async () => {
    twoGroups(inGroups(1, 2, 2, 1), { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(shownGroups(wrapper)).toEqual([
        ['Grupo A 2 equipos', ['Halcones', 'Team Rex']],
        ['Grupo B 2 equipos', ['Lobos', 'Osos']],
      ]),
    )
    expect(wrapper.get('.intro').text()).toContain('2 grupos')
    expect(card(wrapper).text()).toContain('Cada equipo juega contra los de su grupo.')
    await settle()
    expect(card(wrapper).find('select').exists()).toBe(false)
    expect(card(wrapper).find('button').exists()).toBe(false)
  })

  it('draws the teams into the groups for the responsible user', async () => {
    const fetchMock = twoGroups(inGroups())
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(shownGroups(wrapper)).toEqual([
        ['Grupo A 0 equipos', []],
        ['Grupo B 0 equipos', []],
        ['Sin grupo 4 equipos', ['Halcones', 'Lobos', 'Osos', 'Team Rex']],
      ]),
    )
    expect(card(wrapper).text()).toContain(
      'Al crear los partidos, Montana sortea a los equipos sin grupo entre los grupos con menos equipos.',
    )

    await press(wrapper, 'Sortear grupos')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(DRAWN))
    expect(shownGroups(wrapper)).toEqual([
      ['Grupo A 2 equipos', ['Halcones', 'Osos']],
      ['Grupo B 2 equipos', ['Lobos', 'Team Rex']],
    ])
    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(1)
    expect(pendingCount.value).toBe(0)
    // It is what the device keeps, for when there is no signal.
    expect(
      (await readCache<Team[]>('tournament-teams:11'))?.data.map((team) => team.group_number),
    ).toEqual([1, 2, 1, 2])
    expect(findButton(wrapper, 'Sortear de nuevo')).toBeDefined()
    expect(findButton(wrapper, 'Sortear grupos')).toBeUndefined()
  })

  it('asks before drawing again, and can be called off', async () => {
    const fetchMock = twoGroups(inGroups(1, 1, 1, 2))
    const wrapper = await open()
    await cardShown(wrapper)

    await press(wrapper, 'Sortear de nuevo')
    expect(card(wrapper).text()).toContain(
      '¿Sortear de nuevo? Todos los equipos se reparten otra vez al azar.',
    )
    await press(wrapper, 'Cancelar')

    expect(card(wrapper).text()).not.toContain('¿Sortear de nuevo?')
    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(0)

    await press(wrapper, 'Sortear de nuevo')
    await press(wrapper, 'Sí, sortear')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(DRAWN))
    expect(shownGroups(wrapper)).toEqual([
      ['Grupo A 2 equipos', ['Halcones', 'Osos']],
      ['Grupo B 2 equipos', ['Lobos', 'Team Rex']],
    ])
    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(1)
    expect(card(wrapper).text()).not.toContain('¿Sortear de nuevo?')
  })

  it('moves a team to another group', async () => {
    const fetchMock = twoGroups(inGroups(1, 1, 2, 1))
    const wrapper = await open()
    await cardShown(wrapper)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Team Rex').exists()).toBe(true))
    expect((groupOf(wrapper, 'Team Rex').element as HTMLSelectElement).value).toBe('1')
    expect(
      groupOf(wrapper, 'Team Rex')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['Grupo A', 'Grupo B'])

    await groupOf(wrapper, 'Team Rex').setValue('2')

    await vi.waitFor(() =>
      expect(shownGroups(wrapper)).toEqual([
        ['Grupo A 2 equipos', ['Halcones', 'Lobos']],
        ['Grupo B 2 equipos', ['Osos', 'Team Rex']],
      ]),
    )
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'PUT', '/tournaments/11/teams/7/group')).toHaveLength(1),
    )
    expect(
      JSON.parse(String(calls(fetchMock, 'PUT', '/tournaments/11/teams/7/group')[0]![1]?.body)),
    ).toEqual({ group_number: 2 })
    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
    expect((groupOf(wrapper, 'Team Rex').element as HTMLSelectElement).value).toBe('2')
  })

  it('sends nothing when the team is left in its group', async () => {
    const fetchMock = twoGroups(inGroups(1, 1, 2, 1))
    const wrapper = await open()
    await cardShown(wrapper)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Team Rex').exists()).toBe(true))

    await groupOf(wrapper, 'Team Rex').setValue('1')
    await settle()

    expect(pendingCount.value).toBe(0)
    expect(calls(fetchMock, 'PUT', '/tournaments/11/teams/7/group')).toHaveLength(0)
  })

  it('draws once, however many times it is asked', async () => {
    const late = deferred<Response>()
    const fetchMock = twoGroups(inGroups(), { '/tournaments/11/groups': () => late.promise })
    const wrapper = await open()
    await cardShown(wrapper, 3)
    await vi.waitFor(() => expect(findButton(wrapper, 'Sortear grupos')).toBeDefined())

    const button = findButton(wrapper, 'Sortear grupos')!
    void button.trigger('click')
    void button.trigger('click')
    await settle()

    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(1)
    late.resolve(jsonResponse(200, { success: true, data: inGroups(1, 2, 1, 2) }))
    await vi.waitFor(() => expect(card(wrapper).text()).toContain(DRAWN))
  })

  it('puts a team without a group in the one chosen', async () => {
    const fetchMock = twoGroups(inGroups(null, 1, 2, 2))
    const wrapper = await open()
    await cardShown(wrapper, 3)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Halcones').exists()).toBe(true))
    expect(
      groupOf(wrapper, 'Halcones')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['Sin grupo', 'Grupo A', 'Grupo B'])

    await groupOf(wrapper, 'Halcones').setValue('1')

    await vi.waitFor(() =>
      expect(shownGroups(wrapper)).toEqual([
        ['Grupo A 2 equipos', ['Halcones', 'Lobos']],
        ['Grupo B 2 equipos', ['Osos', 'Team Rex']],
      ]),
    )
    await vi.waitFor(() =>
      expect(calls(fetchMock, 'PUT', '/tournaments/11/teams/8/group')).toHaveLength(1),
    )
  })

  it('holds the draw while a move is on its way, so it is not undone', async () => {
    const late = deferred<Response>()
    const fetchMock = twoGroups(inGroups(1, 1, 2, 1), {
      '/tournaments/11/teams/7/group': () => late.promise,
    })
    const wrapper = await open()
    await cardShown(wrapper)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Team Rex').exists()).toBe(true))
    expect(card(wrapper).text()).not.toContain(WAITING)

    await groupOf(wrapper, 'Team Rex').setValue('2')

    await vi.waitFor(() => expect(card(wrapper).text()).toContain(WAITING))
    expect(card(wrapper).text()).toContain('Por enviar')
    expect(findButton(wrapper, 'Sortear de nuevo')!.attributes('disabled')).toBeDefined()
    await press(wrapper, 'Sortear de nuevo')
    expect(card(wrapper).text()).not.toContain('¿Sortear de nuevo?')

    late.resolve(jsonResponse(200, { success: true }))

    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain(WAITING))
    expect(card(wrapper).text()).not.toContain('Por enviar')
    expect(findButton(wrapper, 'Sortear de nuevo')!.attributes('disabled')).toBeUndefined()
    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(0)
  })

  it('moves a team without signal, and sends it once there is some', async () => {
    twoGroups(inGroups(1, 1, 2, 1))
    const wrapper = await open()
    await cardShown(wrapper)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Team Rex').exists()).toBe(true))
    failingFetch()

    await groupOf(wrapper, 'Team Rex').setValue('2')

    await vi.waitFor(() =>
      expect(shownGroups(wrapper)[1]).toEqual(['Grupo B 2 equipos', ['Osos', 'Team Rex']]),
    )
    await vi.waitFor(() => expect(card(wrapper).text()).toContain('Por enviar'))
    expect(pendingCount.value).toBe(1)

    const fetchMock = twoGroups(inGroups(1, 1, 2, 1))
    await flush()

    expect(calls(fetchMock, 'PUT', '/tournaments/11/teams/7/group')).toHaveLength(1)
    await vi.waitFor(() => expect(card(wrapper).text()).not.toContain('Por enviar'))
    expect(shownGroups(wrapper)[1]).toEqual(['Grupo B 2 equipos', ['Osos', 'Team Rex']])
  })

  it('puts the team back and explains why when the API refuses the move', async () => {
    const message = 'El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos.'
    twoGroups(inGroups(1, 1, 2, 1), {
      '/tournaments/11/teams/7/group': () => jsonResponse(409, { success: false, message }),
    })
    const wrapper = await open()
    await cardShown(wrapper)
    await vi.waitFor(() => expect(groupOf(wrapper, 'Team Rex').exists()).toBe(true))

    await groupOf(wrapper, 'Team Rex').setValue('2')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Pasar a Team Rex al Grupo B del torneo Apertura 2027»: ${message}`,
      ),
    )
    expect(shownGroups(wrapper)).toEqual([
      ['Grupo A 3 equipos', ['Halcones', 'Lobos', 'Team Rex']],
      ['Grupo B 1 equipo', ['Osos']],
    ])
  })

  it('needs a connection to draw, and leaves nothing waiting without one', async () => {
    twoGroups(inGroups())
    const wrapper = await open()
    await cardShown(wrapper, 3)
    await vi.waitFor(() => expect(findButton(wrapper, 'Sortear grupos')).toBeDefined())
    setDeviceOnline(false)
    const fetchMock = failingFetch()
    reportNetworkFailure()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain('Necesitas conexión para sortear los grupos.'),
    )
    expect(findButton(wrapper, 'Sortear grupos')!.attributes('disabled')).toBeDefined()
    await press(wrapper, 'Sortear grupos')
    await settle()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(pendingCount.value).toBe(0)
    expect(card(wrapper).find('.alert--error').exists()).toBe(false)
  })

  it('explains why when the API refuses to draw, and offers it again', async () => {
    const message = 'El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos.'
    const fetchMock = twoGroups(inGroups(), {
      '/tournaments/11/groups': () => jsonResponse(409, { success: false, message }),
    })
    const wrapper = await open()
    await cardShown(wrapper, 3)

    await press(wrapper, 'Sortear grupos')

    await vi.waitFor(() => expect(card(wrapper).get('.alert--error').text()).toBe(message))
    expect(shownGroups(wrapper)[2]![0]).toBe('Sin grupo 4 equipos')
    expect(findButton(wrapper, 'Sortear grupos')!.attributes('disabled')).toBeUndefined()
    expect(calls(fetchMock, 'PUT', '/tournaments/11/groups')).toHaveLength(1)
  })

  it('asks to sign in again when the session ended', async () => {
    twoGroups(inGroups(), { '/tournaments/11/groups': () => jsonResponse(401, {}) })
    const { wrapper, auth } = await mountApp(PATH, { token: '1|abc' })
    await cardShown(wrapper, 3)

    await press(wrapper, 'Sortear grupos')

    await vi.waitFor(() => expect(auth.sessionExpired).toBe(true))
  })

  it('asks for teams first while the tournament has none', async () => {
    twoGroups([])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain(
        'Agrega equipos al torneo para repartirlos en sus 2 grupos.',
      ),
    )
    await settle()
    expect(findButton(wrapper, 'Sortear grupos')).toBeUndefined()
    expect(shownGroups(wrapper)).toEqual([
      ['Grupo A 0 equipos', []],
      ['Grupo B 0 equipos', []],
    ])
  })

  it('leaves the groups as they are once the tournament has matches', async () => {
    twoGroups(inGroups(1, 2, 2, 1), {
      '/tournaments/11/fixtures': () => ok([{ ...rexHalcones, group_number: 1 }]),
    })
    const wrapper = await open()

    await cardShown(wrapper)
    await vi.waitFor(() =>
      expect(wrapper.find('[aria-labelledby="fixtures-title"] a').exists()).toBe(true),
    )
    await settle()
    expect(card(wrapper).find('select').exists()).toBe(false)
    expect(findButton(wrapper, 'Sortear de nuevo')).toBeUndefined()
    expect(shownGroups(wrapper)).toEqual([
      ['Grupo A 2 equipos', ['Halcones', 'Team Rex']],
      ['Grupo B 2 equipos', ['Lobos', 'Osos']],
    ])
  })
})
