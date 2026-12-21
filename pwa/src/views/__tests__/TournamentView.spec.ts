import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, teamRex, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import { readCache, writeCache } from '@/lib/cache'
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
      expect((await readCache('tournament-teams:11'))?.data).toEqual([halcones, teamRex]),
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
