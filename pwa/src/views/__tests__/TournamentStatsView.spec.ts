import { describe, expect, it, vi } from 'vitest'
import { fakeApi, ok, rexHalcones, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch } from '@/__tests__/helpers'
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
