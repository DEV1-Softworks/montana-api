import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import type { MatchStats, StatsPlayer } from '@/api/playerStats'
import { CURRENT_USER_KEY } from '@/api/profile'
import { writeCache } from '@/lib/cache'
import { pendingCount } from '@/lib/outbox'

const LIST = '/leagues/3/tournaments/11/fixtures'
const STATS = `${LIST}/21/stats`
const API_STATS = '/tournaments/11/fixtures/21/stats'
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }
/** Team Rex 3–1 Halcones. */
const played: Fixture = { ...rexHalcones, home_score: 3, away_score: 1 }

const player = (id: number, name: string, notes: Partial<StatsPlayer> = {}): StatsPlayer => ({
  id,
  name,
  first_name: null,
  last_name: null,
  scores: 0,
  yellow_cards: 0,
  red_card: false,
  ...notes,
})
/** Ana López and Beto play for Team Rex, Carla for Halcones. */
const anaLopez = player(1, 'Ana', { first_name: 'Ana', last_name: 'López' })
const roster = (rex: StatsPlayer[], halcones: StatsPlayer[]): MatchStats => ({
  fixture_id: 21,
  teams: [
    { id: 7, team_name: 'Team Rex', players: rex },
    { id: 8, team_name: 'Halcones', players: halcones },
  ],
})
const nothingNoted = roster([anaLopez, player(2, 'Beto')], [player(3, 'Carla')])

type Answers = Parameters<typeof fakeApi>[0]

/** The match as Ana, responsible for the league, sees it. The API answers a save with the players as sent. */
function apertura(stats: MatchStats = nothingNoted, answers: Answers = {}) {
  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/fixtures': () => ok([played]),
    [API_STATS]: (init) =>
      init.method === 'PUT' ? jsonResponse(200, { success: true }) : ok(stats),
    ...answers,
  })
}

function sent(fetchMock: ReturnType<typeof fakeApi>) {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith(API_STATS) && init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init!.body)).players)
}

async function openForm() {
  const app = await mountApp(STATS, { token: '1|abc' })
  await vi.waitFor(() => expect(app.wrapper.find('form').exists()).toBe(true))

  return app
}

const field = (wrapper: VueWrapper, label: string) => wrapper.get(`[aria-label="${label}"]`)
const submit = (wrapper: VueWrapper) => wrapper.get('form').trigger('submit')
const teamCards = (wrapper: VueWrapper) =>
  wrapper.findAll('section[aria-labelledby^="team-"]').map((team) => team.text())

describe('FixtureStatsView, the responsible user', () => {
  it('lists the players of both teams, with nothing noted yet', async () => {
    apertura()
    const { wrapper } = await openForm()

    expect(wrapper.get('h1').text()).toBe('Goles y tarjetas')
    expect(wrapper.text()).toContain('Team Rex 3 – 1 Halcones')
    expect(wrapper.text()).toContain('Jornada 1')
    expect(wrapper.text()).toContain('Es opcional')
    expect(wrapper.findAll('.player__name').map((name) => name.text())).toEqual([
      'Ana López',
      'Beto',
      'Carla',
    ])
    expect(teamCards(wrapper)[0]).toContain('Goles registrados: 0 de 3')
    expect(teamCards(wrapper)[1]).toContain('Goles registrados: 0 de 1')
    expect((field(wrapper, 'Goles de Ana López').element as HTMLInputElement).value).toBe('')
    expect((field(wrapper, 'Tarjetas de Beto').element as HTMLSelectElement).value).toBe('0')
    expect(wrapper.get('.back-link').attributes('href')).toBe(LIST)
  })

  it('saves who scored and who was shown a card, and goes back to the schedule', async () => {
    const fetchMock = apertura()
    const { wrapper, router } = await openForm()

    await field(wrapper, 'Goles de Ana López').setValue(' 2 ')
    await field(wrapper, 'Tarjetas de Ana López').setValue('1')
    await field(wrapper, 'Tarjetas de Beto').setValue('11')
    await field(wrapper, 'Tarjetas de Carla').setValue('2')
    expect(teamCards(wrapper)[0]).toContain('Goles registrados: 2 de 3')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        [
          { team_id: 7, user_id: 1, scores: 2, yellow_cards: 1, red_card: false },
          { team_id: 7, user_id: 2, scores: 0, yellow_cards: 1, red_card: true },
          { team_id: 8, user_id: 3, scores: 0, yellow_cards: 2, red_card: false },
        ],
      ]),
    )
    expect(router.currentRoute.value.fullPath).toBe(LIST)
  })

  it('opens with what was noted, and sends nothing when nothing changes', async () => {
    const fetchMock = apertura(
      roster(
        [{ ...anaLopez, scores: 2, yellow_cards: 1 }, player(2, 'Beto', { red_card: true })],
        [player(3, 'Carla')],
      ),
    )
    const { wrapper, router } = await openForm()

    expect((field(wrapper, 'Goles de Ana López').element as HTMLInputElement).value).toBe('2')
    expect((field(wrapper, 'Tarjetas de Ana López').element as HTMLSelectElement).value).toBe('1')
    expect((field(wrapper, 'Tarjetas de Beto').element as HTMLSelectElement).value).toBe('10')
    await submit(wrapper)

    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(LIST))
    await settle()
    expect(sent(fetchMock)).toEqual([])
  })

  it('takes it all back when the fields are emptied', async () => {
    const fetchMock = apertura(roster([{ ...anaLopez, scores: 2 }], [player(3, 'Carla')]))
    const { wrapper } = await openForm()

    await field(wrapper, 'Goles de Ana López').setValue('')
    await submit(wrapper)

    await vi.waitFor(() => expect(sent(fetchMock)).toEqual([[]]))
  })

  it('does not let a team’s players score more than it did', async () => {
    const fetchMock = apertura()
    const { wrapper } = await openForm()

    await field(wrapper, 'Goles de Ana López').setValue('2')
    await field(wrapper, 'Goles de Beto').setValue('2')
    await field(wrapper, 'Goles de Carla').setValue('uno')
    await submit(wrapper)

    expect(wrapper.text()).toContain(
      'Team Rex anotó 3 en el partido: sus jugadores no pueden sumar más goles.',
    )
    expect(wrapper.text()).toContain('Escribe los goles, de 0 a 99.')
    expect(sent(fetchMock)).toEqual([])

    // Each error goes as soon as it is fixed, without saving again.
    await field(wrapper, 'Goles de Beto').setValue('1')
    expect(wrapper.text()).not.toContain('no pueden sumar más')
    expect(wrapper.text()).toContain('Escribe los goles, de 0 a 99.')
    await field(wrapper, 'Goles de Carla').setValue('1')
    expect(wrapper.text()).not.toContain('Escribe los goles')
    await submit(wrapper)

    await vi.waitFor(() => expect(sent(fetchMock)).toHaveLength(1))
  })

  it('never replaces what the user typed with what arrives later', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-fixtures:11', [played])
    await writeCache(CURRENT_USER_KEY, ana)
    await writeCache('fixture-stats:21', roster([anaLopez], []))
    // Fresh from the API, but late: Beto joined, and someone noted a goal of Ana's.
    let arrive: (response: Response) => void = () => {}
    apertura(nothingNoted, {
      [API_STATS]: () => new Promise<Response>((resolve) => (arrive = resolve)),
    })
    const { wrapper } = await openForm()
    await field(wrapper, 'Goles de Ana López').setValue('3')
    await wrapper.get('form').trigger('input')

    arrive(ok(roster([{ ...anaLopez, scores: 1 }, player(2, 'Beto')], [])))

    await vi.waitFor(() => expect(wrapper.find('[aria-label="Goles de Beto"]').exists()).toBe(true))
    expect((field(wrapper, 'Goles de Ana López').element as HTMLInputElement).value).toBe('3')
    expect((field(wrapper, 'Goles de Beto').element as HTMLInputElement).value).toBe('')
  })

  it('works without signal, and shows what waits to be sent', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-fixtures:11', [played])
    await writeCache(CURRENT_USER_KEY, ana)
    await writeCache('fixture-stats:21', nothingNoted)
    failingFetch()
    const first = await openForm()
    expect(first.wrapper.text()).toContain('Sin señal: se guardará en cuanto vuelva la conexión.')

    await field(first.wrapper, 'Goles de Carla').setValue('1')
    await submit(first.wrapper)
    await vi.waitFor(() => expect(pendingCount.value).toBe(1))
    first.wrapper.unmount()

    const { wrapper } = await openForm()
    expect(wrapper.text()).toContain('Por enviar')
    expect((field(wrapper, 'Goles de Carla').element as HTMLInputElement).value).toBe('1')
  })

  it('says when a team has no players to pick from', async () => {
    apertura(roster([anaLopez], []))
    const { wrapper } = await openForm()

    expect(teamCards(wrapper)[1]).toContain('Este equipo no tiene jugadores registrados.')
    expect(teamCards(wrapper)[1]).not.toContain('Goles registrados')
  })

  it('says why the players could not be loaded when none are saved', async () => {
    apertura(nothingNoted, {
      [API_STATS]: () => jsonResponse(500, { success: false, message: 'Algo salió mal.' }),
    })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.find('.alert').exists()).toBe(true))
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it.each<[string, Fixture[], string]>([
    ['has no result yet', [rexHalcones], 'Registra primero el resultado del partido.'],
    [
      'was missed by a team',
      [{ ...rexHalcones, home_score: 3, away_score: 0, no_show_team_id: 8 }],
      'Halcones no se presentó: no hay nada que registrar de los jugadores.',
    ],
    ['is not in the schedule', [], 'No encontramos este partido.'],
  ])('has nothing to note of a match that %s', async (_case, fixtures, reason) => {
    apertura(nothingNoted, { '/tournaments/11/fixtures': () => ok(fixtures) })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.text()).toContain(reason))
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('FixtureStatsView, anyone else', () => {
  const others = { '/leagues': () => ok([ligaNorte]) }

  it('reads what was noted, in words', async () => {
    apertura(
      roster(
        [{ ...anaLopez, scores: 2, yellow_cards: 1 }, player(2, 'Beto', { red_card: true })],
        [player(3, 'Carla', { scores: 1 })],
      ),
      others,
    )
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() => expect(teamCards(wrapper)).toHaveLength(2))
    await settle()
    expect(teamCards(wrapper)).toEqual([
      'Team RexAna López2 goles · amarillaBetoroja',
      'HalconesCarla1 gol',
    ])
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Es opcional')
  })

  it('is told when nobody noted anything', async () => {
    apertura(roster([], []), others)
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Nadie ha registrado los goleadores ni las tarjetas de este partido.',
      ),
    )
    expect(teamCards(wrapper)).toEqual([])
  })

  it('is told when the match has no result yet', async () => {
    apertura(roster([], []), { ...others, '/tournaments/11/fixtures': () => ok([rexHalcones]) })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este partido todavía no tiene resultado.'),
    )
  })
})

describe('FixtureStatsView, American football', () => {
  const football = { '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) }

  it('notes points, and has no cards', async () => {
    const fetchMock = apertura(nothingNoted, football)
    const { wrapper } = await openForm()

    expect(wrapper.get('h1').text()).toBe('Puntos por jugador')
    expect(teamCards(wrapper)[0]).toContain('Puntos registrados: 0 de 3')
    expect(wrapper.find('select').exists()).toBe(false)

    await field(wrapper, 'Puntos de Beto').setValue('4')
    await submit(wrapper)
    expect(wrapper.text()).toContain(
      'Team Rex anotó 3 en el partido: sus jugadores no pueden sumar más puntos.',
    )

    await field(wrapper, 'Puntos de Beto').setValue('3')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        [{ team_id: 7, user_id: 2, scores: 3, yellow_cards: 0, red_card: false }],
      ]),
    )
  })

  it('tells anyone else when it has no scorers noted', async () => {
    apertura(roster([], []), { ...football, '/leagues': () => ok([ligaNorte]) })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Nadie ha registrado los anotadores de este partido.'),
    )
  })
})

describe('FixtureStatsView, suspended players', () => {
  const MARK = 'Suspendido para este partido'
  /** Beto had to miss this match; Ana and Carla didn't. */
  const betoSuspended = roster(
    [{ ...anaLopez, suspended: false }, player(2, 'Beto', { scores: 1, suspended: true })],
    [player(3, 'Carla', { suspended: false })],
  )

  /** Who has the mark, by name. */
  const marked = (wrapper: VueWrapper) =>
    wrapper
      .findAll('.player')
      .filter((row) => row.find('.suspended-note').exists())
      .map((row) => row.get('.player__name').text())

  it('are marked for whoever notes the match, who can still note them', async () => {
    const fetchMock = apertura(betoSuspended)
    const { wrapper } = await openForm()

    expect(marked(wrapper)).toEqual(['Beto'])
    expect(wrapper.get('.suspended-note').text()).toBe(MARK)

    await field(wrapper, 'Goles de Beto').setValue('2')
    await submit(wrapper)

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        [{ team_id: 7, user_id: 2, scores: 2, yellow_cards: 0, red_card: false }],
      ]),
    )
  })

  it('are marked for anyone else when something was noted of them', async () => {
    apertura(betoSuspended, { '/leagues': () => ok([ligaNorte]) })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() => expect(teamCards(wrapper)).toHaveLength(1))
    await settle()
    expect(marked(wrapper)).toEqual(['Beto'])
    expect(teamCards(wrapper)[0]?.replace(/\s+/g, ' ')).toBe(`Team RexBeto ${MARK} 1 gol`)
  })

  it('are not marked when the API says nothing of it', async () => {
    apertura()
    const { wrapper } = await openForm()

    expect(wrapper.findAll('.player')).toHaveLength(3)
    expect(wrapper.text()).not.toContain(MARK)
  })

  it.each([
    ['whoever notes the match', ligaDeAna],
    ['anyone else', ligaNorte],
  ])('are never marked in American football, for %s', async (_case, league) => {
    apertura(betoSuspended, {
      '/leagues': () => ok([league]),
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]),
    })
    const { wrapper } = await mountApp(STATS, { token: '1|abc' })

    await vi.waitFor(() => expect(wrapper.findAll('.player').length).toBeGreaterThan(0))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Puntos por jugador'))
    await settle()
    expect(wrapper.text()).toContain('Beto')
    expect(wrapper.find('.suspended-note').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspendido')
  })
})
