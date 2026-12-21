import { describe, expect, it, vi } from 'vitest'
import { aperturaWithoutLimit, fakeApi, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch } from '@/__tests__/helpers'
import { recordResult } from '@/api/fixtures'
import { saveMatchStats, type TournamentStats } from '@/api/playerStats'
import { writeCache } from '@/lib/cache'
import { enqueue, flush } from '@/lib/outbox'

const PATH = '/leagues/3/tournaments/11/stats'
const WAITING = 'Hay cambios por enviar.'

const rex = { id: 7, team_name: 'Team Rex' }
const halcones = { id: 8, team_name: 'Halcones' }
const person = (
  id: number,
  name: string,
  first: string | null = null,
  last: string | null = null,
) => ({
  id,
  name,
  first_name: first,
  last_name: last,
})
const [ana, beto, carla] = [
  person(1, 'ana90', 'Ana', 'López'),
  person(2, 'Beto'),
  person(3, 'Carla'),
]
const lists: TournamentStats = {
  scorers: [
    { position: 1, player: ana, team: rex, scores: 5 },
    { position: 1, player: carla, team: halcones, scores: 5 },
    { position: 3, player: beto, team: rex, scores: 1 },
  ],
  cards: [
    { player: beto, team: rex, yellow_cards: 1, red_cards: 1 },
    { player: ana, team: rex, yellow_cards: 3, red_cards: 0 },
  ],
}

function apertura(answers: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/stats': () => ok(lists),
    ...answers,
  })
}

const open = async () => (await mountApp(PATH, { token: '1|abc' })).wrapper

type Wrapper = Awaited<ReturnType<typeof open>>

function table(wrapper: Wrapper, title: string) {
  return wrapper
    .findAll(`[aria-labelledby="${title}"] tbody tr`)
    .map((row) => row.findAll('td, th').map((cell) => cell.text().replace(/\s+/g, ' ')))
}

describe('TournamentStatsView', () => {
  it('lists the scorers and the players shown a card, each with their team', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(table(wrapper, 'scorers-title')).toEqual([
        ['1', 'Ana López Team Rex', '5'],
        ['1', 'Carla Halcones', '5'],
        ['3', 'Beto Team Rex', '1'],
      ]),
    )
    expect(table(wrapper, 'cards-title')).toEqual([
      ['Beto Team Rex', '1', '1'],
      ['Ana López Team Rex', '3', '0'],
    ])
    expect(wrapper.get('h1').text()).toBe('Goleadores y tarjetas')
    expect(wrapper.get('#scorers-title').text()).toBe('Goleadores')
    expect(wrapper.findAll('[aria-labelledby="scorers-title"] thead th').at(-1)?.text()).toBe(
      'Goles',
    )
    expect(wrapper.text()).toContain('es opcional')
    expect(wrapper.get('.back-link').text()).toBe('‹ Apertura 2027')
    expect(wrapper.get('.back-link').attributes('href')).toBe('/leagues/3/tournaments/11')
    expect(wrapper.text()).not.toContain(WAITING)
  })

  it('says when nobody noted anything yet', async () => {
    apertura({ '/tournaments/11/stats': () => ok({ scorers: [], cards: [] }) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Todavía no hay goleadores registrados.'),
    )
    expect(wrapper.text()).toContain('Todavía no hay tarjetas registradas.')
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('says when the tournament is gone', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este torneo.'))
    expect(wrapper.find('table').exists()).toBe(false)
  })

  it('lists only who scored the points in American football', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(table(wrapper, 'scorers-title')).toHaveLength(3))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Anotadores'))
    expect(wrapper.get('#scorers-title').text()).toBe('Anotadores')
    expect(wrapper.findAll('[aria-labelledby="scorers-title"] thead th').at(-1)?.text()).toBe(
      'Puntos',
    )
    expect(wrapper.find('[aria-labelledby="cards-title"]').exists()).toBe(false)
  })

  it('shows the saved lists without signal, and counts a waiting change once it is sent', async () => {
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-stats:11', lists)
    failingFetch()
    const wrapper = await open()
    const played = { ...rexHalcones, home_score: 3, away_score: 1 }
    await enqueue(
      saveMatchStats(
        played,
        [{ team_id: 7, user_id: 2, scores: 3, yellow_cards: 0, red_card: false }],
        1,
      ),
    )

    await vi.waitFor(() => expect(wrapper.text()).toContain(WAITING))
    expect(table(wrapper, 'scorers-title')[2]).toEqual(['3', 'Beto Team Rex', '1'])

    apertura({
      '/tournaments/11/fixtures/21/stats': () => ok({ fixture_id: 21, teams: [] }),
      '/tournaments/11/stats': () =>
        ok({ ...lists, scorers: [{ position: 1, player: beto, team: rex, scores: 4 }] }),
    })
    await flush()

    await vi.waitFor(() =>
      expect(table(wrapper, 'scorers-title')).toEqual([['1', 'Beto Team Rex', '4']]),
    )
    expect(wrapper.text()).not.toContain(WAITING)
  })
})

describe('TournamentStatsView, suspended players', () => {
  const NOBODY = 'Nadie está suspendido para el próximo partido de su equipo.'
  const suspended = [
    { player: beto, team: rex, matches: 1, reasons: ['sent_off'] },
    { player: carla, team: halcones, matches: 2, reasons: ['sent_off', 'yellow_cards'] },
  ]

  const section = (wrapper: Wrapper) => wrapper.find('[aria-labelledby="suspended-title"]')
  const rows = (wrapper: Wrapper) =>
    section(wrapper)
      .findAll('li')
      .map((row) => row.findAll(':scope > *').map((line) => line.text()))

  it('are listed with their team, how many matches they miss and why', async () => {
    apertura({ '/tournaments/11/stats': () => ok({ ...lists, suspended }) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(rows(wrapper)).toEqual([
        ['Beto', 'Team Rex', '1 partido · expulsión'],
        ['Carla', 'Halcones', '2 partidos · expulsión y acumulación de amarillas'],
      ]),
    )
    expect(section(wrapper).get('h2').text()).toBe('Suspendidos')
    expect(section(wrapper).text()).toContain('Se pierden el próximo partido de su equipo.')
    expect(section(wrapper).text()).not.toContain(NOBODY)
  })

  it('says when nobody is, and what would suspend a player', async () => {
    apertura({ '/tournaments/11/stats': () => ok({ ...lists, suspended: [] }) })
    const wrapper = await open()

    await vi.waitFor(() => expect(section(wrapper).exists()).toBe(true))
    expect(section(wrapper).text()).toContain(NOBODY)
    expect(section(wrapper).find('li').exists()).toBe(false)
    expect(section(wrapper).text().replace(/\s+/g, ' ')).toContain(
      'Suspensiones: un partido por expulsión, y uno cada 5 amarillas acumuladas. ' +
        'Las dos amarillas de una expulsión no cuentan, y la cuenta empieza de nuevo en la liguilla.',
    )
  })

  it('says yellow cards do not add up in a tournament without a limit', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, yellow_card_limit: null }]),
    })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(section(wrapper).text()).toContain('Las amarillas no se acumulan.'),
    )
    // With nothing to count, how they are counted isn't said.
    expect(section(wrapper).text()).not.toContain('liguilla')
  })

  it('reads lists saved before the API told who is suspended', async () => {
    apertura({ '/leagues/3/tournaments': () => ok([aperturaWithoutLimit]) })
    const wrapper = await open()

    // The lists of the first tests have no suspended players at all.
    await vi.waitFor(() => expect(section(wrapper).text()).toContain(NOBODY))
    expect(section(wrapper).text()).not.toContain('Suspensiones:')
  })

  it('are never listed in American football, whatever the API answers', async () => {
    apertura({
      '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2, yellow_card_limit: 5 }]),
      '/tournaments/11/stats': () => ok({ ...lists, suspended }),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(table(wrapper, 'scorers-title')).toHaveLength(3))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Anotadores'))
    expect(section(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspendidos')
    expect(wrapper.text()).not.toContain('Suspensiones')
    expect(wrapper.text()).not.toContain('amarillas')
  })

  it('wait for a result still to be sent, which says who missed a match', async () => {
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-stats:11', { ...lists, suspended })
    failingFetch()
    const wrapper = await open()
    await vi.waitFor(() => expect(rows(wrapper)).toHaveLength(2))
    expect(wrapper.text()).not.toContain(WAITING)

    await enqueue(recordResult(rexHalcones, { home_score: 3, away_score: 1 }, 1))

    await vi.waitFor(() => expect(wrapper.text()).toContain(WAITING))

    // Once it is sent the lists are asked for again: Beto missed that match.
    apertura({ '/tournaments/11/stats': () => ok({ ...lists, suspended: [suspended[1]] }) })
    await flush()

    await vi.waitFor(() => expect(rows(wrapper).map(([name]) => name)).toEqual(['Carla']))
    expect(wrapper.text()).not.toContain(WAITING)
  })

  it('do not make an American football result count as a change of its lists', async () => {
    await writeCache('league-tournaments:3', [{ ...torneoApertura, sport: 2 }])
    await writeCache('tournament-stats:11', lists)
    failingFetch()
    const wrapper = await open()
    await vi.waitFor(() => expect(table(wrapper, 'scorers-title')).toHaveLength(3))

    await enqueue(recordResult(rexHalcones, { home_score: 21, away_score: 7 }, 2))
    await vi.waitFor(() => expect(wrapper.text()).toContain('1 cambio'))

    expect(wrapper.text()).not.toContain(WAITING)
  })
})
