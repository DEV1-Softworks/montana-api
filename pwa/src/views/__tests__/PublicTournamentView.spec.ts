import { describe, expect, it, vi } from 'vitest'
import { fakeApi, ok, rexHalcones } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { failingFetch, jsonResponse, sentHeaders, settle } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import type { PublicTournament } from '@/api/publicTournament'
import type { Standing } from '@/api/standings'
import { readCache, writeCache } from '@/lib/cache'

const TOKEN = 'k3x9v2m7q1w8e5r4t6y0u3i9o2p5a7s1'
const PATH = `/t/${TOKEN}`
const API = `/public/tournaments/${TOKEN}`
const KEY = `public-tournament:${TOKEN}`

const row = (position: number, id: number, name: string, points: number): Standing => ({
  position,
  team: { id, team_name: name },
  played: 1,
  won: points === 3 ? 1 : 0,
  drawn: 0,
  lost: points === 3 ? 0 : 1,
  score_for: points === 3 ? 3 : 1,
  score_against: points === 3 ? 1 : 3,
  score_difference: points === 3 ? 2 : -2,
  points,
})

const toros = { id: 9, team_name: 'Toros' }
/** Team Rex 3–1 Halcones, at Cancha 2; Toros rested. Then Halcones vs. Toros. */
const played: Fixture = {
  ...rexHalcones,
  match_time: '18:30',
  field_name: 'Cancha 2',
  home_score: 3,
  away_score: 1,
}
const next: Fixture = {
  ...rexHalcones,
  id: 22,
  round: 2,
  match_date: '2027-01-23',
  home_team: rexHalcones.away_team,
  away_team: toros,
}

const apertura: PublicTournament = {
  tournament: {
    tournament_name: 'Apertura 2027',
    sport: 1,
    description: 'Torneo de 8 jornadas.',
    rules_url: 'https://example.com/reglamento.pdf',
    start_date: '2027-01-16',
    format: 1,
    league_name: 'Liga Norte',
  },
  fixtures: [played, next],
  standings: [row(1, 7, 'Team Rex', 3), row(2, 8, 'Halcones', 0)],
}

const shares = (shared: PublicTournament = apertura) => fakeApi({ [API]: () => ok(shared) })
const gone = () =>
  fakeApi({ [API]: () => jsonResponse(404, { success: false, message: 'Torneo no encontrado.' }) })

const open = async (token: string | null = null) => (await mountApp(PATH, { token })).wrapper

type Wrapper = Awaited<ReturnType<typeof open>>

const roundsOf = (wrapper: Wrapper) =>
  wrapper.findAll('section[aria-labelledby^="round-"]').map((round) => ({
    name: round.get('h2').text(),
    matches: round.findAll('li').map((match) =>
      match
        .findAll('h3, p')
        .map((line) => line.text().replace(/\s+/g, ' '))
        .join(' | '),
    ),
    resting: round.findAll('section > p').map((line) => line.text()),
  }))

describe('PublicTournamentView', () => {
  it('shows the tournament, its table and its matches to someone without an account', async () => {
    const fetchMock = shares()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))
    expect(wrapper.get('h1').text()).toBe('Apertura 2027')
    expect(wrapper.get('.intro').text()).toContain('Liga Norte')
    expect(wrapper.text()).toContain('Torneo de 8 jornadas.')
    expect(wrapper.text()).toContain('Fútbol')
    expect(wrapper.text()).toContain('Inicio: 16 de enero de 2027')
    expect(wrapper.get('a[target="_blank"]').attributes()).toMatchObject({
      href: 'https://example.com/reglamento.pdf',
      rel: 'noopener noreferrer',
    })
    expect(
      wrapper
        .findAll('[aria-labelledby="standings-title"] tbody tr')
        .map((line) => line.get('th').element.firstChild?.textContent?.trim()),
    ).toEqual(['Team Rex', 'Halcones'])
    expect(roundsOf(wrapper)).toEqual([
      {
        name: 'Jornada 1',
        matches: ['Team Rex 3 – 1 Halcones | sábado, 16 de enero · 18:30 · Cancha 2'],
        resting: ['Descansa: Toros'],
      },
      {
        name: 'Jornada 2',
        matches: ['Halcones vs. Toros | sábado, 23 de enero'],
        resting: ['Descansa: Team Rex'],
      },
    ])
    expect(wrapper.text()).toContain('En cada partido, el primer equipo es el local.')

    // Nobody is asked who they are, and nothing can be changed from here.
    expect(sentHeaders(fetchMock)).not.toHaveProperty('Authorization')
    expect(fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/v1/, ''))).toEqual([
      API,
    ])
    expect(wrapper.findAll('form, input, select')).toEqual([])
    expect(wrapper.findAll('a').map((link) => link.text())).toEqual([
      'Ver reglamento',
      'Conocer Montana',
    ])
  })

  it('invites visitors to Montana, and takes signed-in users back home', async () => {
    shares()
    const visitor = await open()
    await vi.waitFor(() => expect(visitor.find('h1').exists()).toBe(true))
    expect(visitor.get('.brand').text()).toBe('Montana')
    expect(visitor.find('.back-link').exists()).toBe(false)
    expect(visitor.get('[aria-labelledby="about-title"] a').attributes('href')).toBe('/welcome')

    const member = await open('1|abc')
    await vi.waitFor(() => expect(member.find('h1').exists()).toBe(true))
    expect(member.get('.back-link').attributes('href')).toBe('/')
    expect(member.find('.brand').exists()).toBe(false)
    expect(member.find('[aria-labelledby="about-title"]').exists()).toBe(false)
  })

  it('lists the playoffs first, with who won each tie and the champion', async () => {
    const final: Fixture = {
      ...played,
      id: 30,
      round: 3,
      stage: 5,
      bracket_position: 1,
      home_score: 2,
      away_score: 2,
      home_penalties: 4,
      away_penalties: 3,
    }
    shares({ ...apertura, fixtures: [played, final] })
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(roundsOf(wrapper).map((round) => round.name)).toEqual(['Final', 'Jornada 1'])
    expect(roundsOf(wrapper)[0]?.matches[0]).toContain('Team Rex 2 (4) – (3) 2 Halcones')
    expect(roundsOf(wrapper)[0]?.resting).toEqual([])
    expect(wrapper.get('.alert--success').text()).toBe('Campeón: Team Rex')
  })

  it('opens a link that some app wrote in capitals', async () => {
    const fetchMock = shares()
    const { wrapper } = await mountApp(PATH.toUpperCase().replace('/T/', '/t/'))

    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(new RegExp(`${API}$`))
  })

  it('says what changed in a match that was moved', async () => {
    const was = { match_date: '2099-01-16', match_time: '18:30', field_name: 'Cancha 2' }
    shares({
      ...apertura,
      fixtures: [
        played,
        {
          ...next,
          ...was,
          field_name: 'Cancha 1',
          moved_at: '2098-12-21T15:00:00.000000Z',
          moved_from: was,
        },
      ],
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(wrapper.findAll('.moved-note').map((note) => note.text())).toEqual([
      'Cambió de cancha. Antes: viernes, 16 de enero · 18:30 · Cancha 2',
    ])
  })

  it('says that a match is postponed, instead of the day it had', async () => {
    shares({
      ...apertura,
      fixtures: [played, { ...next, postponed_at: '2027-01-10T15:00:00.000000Z' }],
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(roundsOf(wrapper)[1]?.matches).toEqual([
      'Halcones vs. Toros | Por reprogramar | Pospuesto. Antes: sábado, 23 de enero',
    ])
  })

  it('says which team did not show up', async () => {
    shares({
      ...apertura,
      fixtures: [{ ...played, home_score: 3, away_score: 0, no_show_team_id: 8 }],
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Halcones no se presentó.'))
  })

  it('words the table as American football does', async () => {
    shares({ ...apertura, tournament: { ...apertura.tournament, sport: 2 } })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('table').exists()).toBe(true))
    expect(wrapper.findAll('thead th').map((heading) => heading.text())).toContain('AVG')
    expect(wrapper.text()).toContain('Fútbol americano')
  })

  it('says so when the tournament has no matches yet', async () => {
    shares({ ...apertura, fixtures: [], standings: [] })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este torneo todavía no tiene partidos.'),
    )
    expect(wrapper.text()).toContain('La tabla aparecerá cuando el torneo tenga partidos.')
    expect(wrapper.find('table').exists()).toBe(false)
    expect(roundsOf(wrapper)).toEqual([])
  })

  it('keeps a rules link that is not a safe one off the page', async () => {
    shares({
      ...apertura,
      tournament: { ...apertura.tournament, rules_url: 'javascript:alert(1)' },
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))
    expect(wrapper.find('a[target="_blank"]').exists()).toBe(false)
  })

  it('says the link is no longer available when it was turned off', async () => {
    gone()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('h1').text()).toBe('Este enlace ya no está disponible'),
    )
    expect(wrapper.text()).toContain('Pídele uno nuevo.')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.find('[aria-labelledby="about-title"]').exists()).toBe(true)
  })

  it('forgets the copy saved on the device once the link is turned off', async () => {
    await writeCache(KEY, apertura)
    gone()
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.get('h1').text()).toBe('Este enlace ya no está disponible'),
    )
    expect(wrapper.text()).not.toContain('Apertura 2027')
    await expect(readCache(KEY)).resolves.toBeUndefined()

    // Not even later, without signal.
    failingFetch()
    const later = await open()
    await settle()
    expect(later.text()).not.toContain('Apertura 2027')
  })

  it('shows the copy saved on the device when there is no signal', async () => {
    shares()
    const first = await open()
    await vi.waitFor(() => expect(first.find('h1').exists()).toBe(true))
    await vi.waitFor(async () => expect(await readCache(KEY)).toBeDefined())
    first.unmount()

    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Mostrando la información guardada'))
    expect(wrapper.get('h1').text()).toBe('Apertura 2027')
    expect(roundsOf(wrapper)).toHaveLength(2)
  })

  it('says why when it cannot be loaded and nothing is saved', async () => {
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('.alert--error').exists()).toBe(true))
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('ya no está disponible')
  })

  it('refreshes when asked', async () => {
    const fetchMock = shares()
    const wrapper = await open()
    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))

    fakeApi({
      [API]: () =>
        ok({
          ...apertura,
          tournament: { ...apertura.tournament, tournament_name: 'Clausura 2027' },
        }),
    })
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Actualizar')!
      .trigger('click')

    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Clausura 2027'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
