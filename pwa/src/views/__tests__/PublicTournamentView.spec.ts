import { describe, expect, it, vi } from 'vitest'
import { fakeApi, ok, rexHalcones } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { clockAt, failingFetch, jsonResponse, sentHeaders, settle } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import type { PublicTournament } from '@/api/publicTournament'
import type { Standing } from '@/api/standings'
import type { ListedSuspension } from '@/api/suspensions'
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

  // Half past midnight in the centre, on the 18th: the day after the match.
  it.each<[string, string | undefined, number]>([
    ['is over in Cancún', 'America/Cancun', 0],
    ['is over in the centre', 'America/Mexico_City', 0],
    ['is over for a copy saved before the API told the time zone', undefined, 0],
    ['goes on in Tijuana', 'America/Tijuana', 1],
  ])('tells of a move while the match’s day %s', async (_case, timezone, notes) => {
    const was = { match_date: '2027-01-16', match_time: '18:30', field_name: 'Cancha 2' }

    clockAt('2027-01-18T06:30:00Z')
    shares({
      ...apertura,
      tournament: { ...apertura.tournament, ...(timezone ? { timezone } : {}) },
      fixtures: [
        played,
        {
          ...next,
          ...was,
          match_date: '2027-01-17',
          moved_at: '2027-01-10T15:00:00.000000Z',
          moved_from: was,
        },
      ],
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    await settle()
    expect(wrapper.findAll('.moved-note')).toHaveLength(notes)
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

  it('tells the branch and the groups, with a table and the matches of each', async () => {
    const lobos = { id: 10, team_name: 'Lobos' }
    const osos = { id: 11, team_name: 'Osos' }
    shares({
      tournament: { ...apertura.tournament, sport: 3, branch: 3, group_count: 2 },
      fixtures: [
        { ...played, group_number: 1 },
        { ...played, id: 30, group_number: 2, home_team: lobos, away_team: osos },
      ],
      standings: [
        { ...row(1, 7, 'Team Rex', 3), group_number: 1 },
        { ...row(2, 8, 'Halcones', 0), group_number: 1 },
        { ...row(1, 10, 'Lobos', 3), group_number: 2 },
        { ...row(2, 11, 'Osos', 0), group_number: 2 },
      ],
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('table').exists()).toBe(true))
    expect(wrapper.get('.intro').text()).toContain('Flag football')
    expect(wrapper.get('.intro').text()).toContain('Rama mixta')
    expect(wrapper.get('.intro').text()).toContain('2 grupos')
    expect(wrapper.findAll('caption').map((caption) => caption.text())).toEqual([
      'Grupo A',
      'Grupo B',
    ])
    expect(roundsOf(wrapper)).toEqual([
      {
        name: 'Jornada 1',
        matches: [
          'Team Rex 3 – 1 Halcones | Grupo A · sábado, 16 de enero · 18:30 · Cancha 2',
          'Lobos 3 – 1 Osos | Grupo B · sábado, 16 de enero · 18:30 · Cancha 2',
        ],
        resting: [],
      },
    ])
  })

  it('tells neither for a tournament of one group that never chose a branch', async () => {
    shares()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('table').exists()).toBe(true))
    expect(wrapper.text()).not.toContain('Rama')
    expect(wrapper.text()).not.toContain('rupo')
    expect(wrapper.find('caption').exists()).toBe(false)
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

describe('PublicTournamentView, suspended players', () => {
  /** As the public link sends them: one name each, and nothing else. */
  const suspended: ListedSuspension[] = [
    {
      player: { name: 'beto99' },
      team: { id: 7, team_name: 'Team Rex' },
      matches: 1,
      reasons: ['sent_off'],
    },
    {
      player: { name: 'Carla Ruiz' },
      team: { id: 8, team_name: 'Halcones' },
      matches: 2,
      reasons: ['sent_off', 'yellow_cards'],
    },
  ]
  const soccer = (limit: number | null, listed = suspended): PublicTournament => ({
    ...apertura,
    tournament: { ...apertura.tournament, yellow_card_limit: limit },
    suspended: listed,
  })
  const section = (wrapper: Wrapper) => wrapper.find('[aria-labelledby="suspended-title"]')
  const listed = (wrapper: Wrapper) =>
    section(wrapper)
      .findAll('li')
      .map((row) => row.findAll(':scope > *').map((line) => line.text()))

  it('lists who misses their team’s next match, to someone without an account', async () => {
    const fetchMock = shares(soccer(5))
    const wrapper = await open()

    await vi.waitFor(() => expect(section(wrapper).exists()).toBe(true))
    expect(section(wrapper).get('h2').text()).toBe('Suspendidos')
    expect(section(wrapper).text()).toContain(
      'Se pierden el próximo partido de su equipo, por sus tarjetas.',
    )
    expect(listed(wrapper)).toEqual([
      ['beto99', 'Team Rex', '1 partido · expulsión'],
      ['Carla Ruiz', 'Halcones', '2 partidos · expulsión y acumulación de amarillas'],
    ])
    // Names, and nothing to open: nobody here has a page of their own.
    expect(section(wrapper).findAll('a')).toHaveLength(0)
    // Between the table and the matches.
    expect(wrapper.findAll('section.card h2').map((title) => title.text())).toEqual([
      'Tabla de posiciones',
      'Suspendidos',
      'Jornada 1',
      'Jornada 2',
      '¿Organizas una liga o tienes un equipo?',
    ])
    // Still one request, without a session.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentHeaders(fetchMock).Authorization).toBeUndefined()
  })

  it('says what suspends a player in the tournament', async () => {
    shares(soccer(3))
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))
    expect(wrapper.get('header').text()).toContain(
      'Suspensiones: un partido por expulsión, y uno cada 3 amarillas acumuladas.',
    )
  })

  it('says so when yellow cards never add up', async () => {
    shares(soccer(null))
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.find('h1').exists()).toBe(true))
    expect(wrapper.get('header').text()).toContain(
      'Suspensiones: un partido por expulsión. Las amarillas no se acumulan.',
    )
  })

  it('has no card while nobody is suspended, and still says the rule', async () => {
    shares(soccer(5, []))
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(section(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspendidos')
    expect(wrapper.get('header').text()).toContain('uno cada 5 amarillas acumuladas')
  })

  it('shows nothing of it in American football, whatever the API sends', async () => {
    shares({
      ...apertura,
      tournament: { ...apertura.tournament, sport: 2, yellow_card_limit: 5 },
      suspended,
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(wrapper.text()).toContain('Fútbol americano')
    expect(section(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/uspen|amarilla|expulsi|beto99|Carla/)
  })

  describe('when the tournament keeps them to itself', () => {
    const NOTE = 'Esta página no muestra quiénes están suspendidos.'
    const kept = (listed: ListedSuspension[] = []): PublicTournament => ({
      ...soccer(5, listed),
      tournament: { ...soccer(5).tournament, public_suspensions: false },
    })

    it('says so, with the rule, instead of reading as nobody being suspended', async () => {
      shares(kept())
      const wrapper = await open()

      await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
      expect(section(wrapper).exists()).toBe(false)
      expect(wrapper.get('header').text()).toContain('uno cada 5 amarillas acumuladas')
      expect(wrapper.get('header').text()).toContain(NOTE)
      expect(wrapper.findAll('section.card h2').map((title) => title.text())).toEqual([
        'Tabla de posiciones',
        'Jornada 1',
        'Jornada 2',
        '¿Organizas una liga o tienes un equipo?',
      ])
    })

    it('names nobody, whatever comes with it', async () => {
      // An answer that names them all the same, as a stale one in between might.
      shares(kept(suspended))
      const wrapper = await open()

      await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
      expect(section(wrapper).exists()).toBe(false)
      expect(wrapper.text()).not.toMatch(/beto99|Carla/)
    })

    it('does not say it of a tournament that names them, or of one saved before the choice', async () => {
      shares({
        ...soccer(5),
        tournament: { ...soccer(5).tournament, public_suspensions: true },
      })
      const shown = await open()

      await vi.waitFor(() => expect(listed(shown)).toHaveLength(2))
      expect(shown.text()).not.toContain(NOTE)
      shown.unmount()

      shares(soccer(5))
      const before = await open()

      await vi.waitFor(() => expect(listed(before)).toHaveLength(2))
      expect(before.text()).not.toContain(NOTE)
    })

    it('says nothing of it in American football', async () => {
      shares({
        ...apertura,
        tournament: { ...apertura.tournament, sport: 2, public_suspensions: false },
      })
      const wrapper = await open()

      await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
      expect(wrapper.text()).not.toMatch(/uspen/)
    })

    it('takes the names off a saved copy once it learns of it', async () => {
      await writeCache(KEY, soccer(5))
      shares(kept())
      const wrapper = await open()

      await vi.waitFor(() => expect(wrapper.text()).toContain(NOTE))
      expect(section(wrapper).exists()).toBe(false)
      await vi.waitFor(async () =>
        expect((await readCache<PublicTournament>(KEY))?.data.suspended).toEqual([]),
      )
    })
  })

  it('opens a copy saved before the link told who is suspended', async () => {
    // The tournament of the first tests has neither the limit nor the list.
    await writeCache(KEY, apertura)
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(roundsOf(wrapper)).toHaveLength(2))
    expect(section(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Suspensiones')
  })

  it('shows the saved list without signal, and the new one once there is some', async () => {
    await writeCache(KEY, soccer(5))
    failingFetch()
    const offline = await open()

    await vi.waitFor(() => expect(listed(offline)).toHaveLength(2))
    expect(offline.text()).toContain('Mostrando la información guardada')
    offline.unmount()

    // Beto missed his match: only Carla is left.
    shares(soccer(5, [suspended[1]!]))
    const wrapper = await open()

    await vi.waitFor(() => expect(listed(wrapper)).toHaveLength(1))
    expect(listed(wrapper)[0]?.[0]).toBe('Carla Ruiz')
    await expect(readCache(KEY)).resolves.toMatchObject({ data: { suspended: [suspended[1]] } })
  })
})
