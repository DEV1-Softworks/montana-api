import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ana, fakeApi, ligaNorte, ok, rexHalcones, teamRex, torneoApertura } from '@/__tests__/api'
import { mountApp } from '@/__tests__/app'
import { clockAt, failingFetch, jsonResponse, settle } from '@/__tests__/helpers'
import type { Fixture } from '@/api/fixtures'
import { CURRENT_USER_KEY } from '@/api/profile'
import { readCache, writeCache } from '@/lib/cache'
import { resetConnectivity } from '@/lib/connectivity'
import { flush, pendingCount } from '@/lib/outbox'

const PATH = '/leagues/3/tournaments/11/fixtures'
const ligaDeAna = { ...ligaNorte, responsible_user_id: ana.id }
const halcones = { ...teamRex, id: 8, team_name: 'Halcones' }
const toros = { id: 9, team_name: 'Toros' }
const halconesToros: Fixture = {
  ...rexHalcones,
  id: 22,
  round: 2,
  match_date: '2027-01-23',
  match_time: '18:30',
  field_name: 'Cancha 2',
  home_team: rexHalcones.away_team,
  away_team: toros,
}
const drawn = [rexHalcones, halconesToros]

type Answers = Parameters<typeof fakeApi>[0]

/** Apertura 2027 as Ana, responsible for its league, sees it: its schedule starts as given. */
function apertura(initial: Fixture[] = [], answers: Answers = {}) {
  let fixtures = initial

  return fakeApi({
    '/leagues': () => ok([ligaDeAna]),
    '/leagues/3/tournaments': () => ok([torneoApertura]),
    '/tournaments/11/teams': () => ok([teamRex, halcones]),
    '/tournaments/11/fixtures': (init) => {
      if (init.method === 'POST') {
        fixtures = drawn
      } else if (init.method === 'DELETE') {
        fixtures = []
      }

      return ok(fixtures)
    },
    ...answers,
  })
}

const open = async () => (await mountApp(PATH, { token: '1|abc' })).wrapper

function findButton(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('button').find((candidate) => candidate.text() === text)
}

async function press(wrapper: VueWrapper, text: string) {
  await vi.waitFor(() => expect(findButton(wrapper, text), text).toBeDefined())
  await findButton(wrapper, text)!.trigger('click')
}

function shownRounds(wrapper: VueWrapper) {
  return wrapper.findAll('section[aria-labelledby^="round-"]').map((round) => round.text())
}

function calls(fetchMock: ReturnType<typeof fakeApi>, method: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/tournaments/11/fixtures') && init?.method === method,
  )
}

describe('FixturesView', () => {
  it('shows each round to anyone, with nothing to change', async () => {
    apertura(drawn, { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    await settle()
    const [first, second] = shownRounds(wrapper)
    expect(first).toContain('Jornada 1')
    expect(first).toContain('Team Rex vs. Halcones')
    expect(first).toContain('sábado, 16 de enero')
    expect(first).toContain('Descansa: Toros')
    expect(second).toContain('Halcones vs. Toros')
    expect(second).toContain('sábado, 23 de enero · 18:30 · Cancha 2')
    expect(second).toContain('Descansa: Team Rex')
    expect(wrapper.text()).not.toContain('Editar')
    expect(wrapper.text()).not.toContain('Eliminar')
    expect(wrapper.get('.back-link').text()).toBe('‹ Apertura 2027')
    expect(wrapper.get('.back-link').attributes('href')).toBe('/leagues/3/tournaments/11')
  })

  it('tells anyone else when there are none yet', async () => {
    apertura([], { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Este torneo todavía no tiene partidos.'),
    )
    await settle()
    expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
  })

  it('keeps showing the saved ones without signal', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-fixtures:11', drawn)
    failingFetch()
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
  })

  it('says why when they cannot be loaded and none are saved', async () => {
    apertura([], { '/tournaments/11/fixtures': () => jsonResponse(500, {}) })
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Montana tiene un problema temporal.'))
    // Not knowing whether there are any, it doesn't offer to make them.
    expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
  })

  it.each<[string, Answers]>([
    ['the tournament is not in its league', { '/leagues/3/tournaments': () => ok([]) }],
    ['the league was deleted', { '/leagues': () => ok([]) }],
  ])('says it was not found when %s', async (_case, answers) => {
    apertura(drawn, answers)
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('No encontramos este torneo.'))
    expect(shownRounds(wrapper)).toEqual([])
  })
})

describe('FixturesView, results', () => {
  it('shows the scores, and who did not show up', async () => {
    apertura([
      { ...rexHalcones, home_score: 2, away_score: 1 },
      { ...halconesToros, home_score: 3, away_score: 0, no_show_team_id: 9 },
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    const [first, second] = shownRounds(wrapper)
    expect(first).toContain('Team Rex 2 – 1 Halcones')
    expect(first).not.toContain('no se presentó')
    expect(second).toContain('Halcones 3 – 0 Toros')
    expect(second).toContain('Toros no se presentó.')
  })

  it('keeps the schedule from being deleted', async () => {
    apertura([{ ...rexHalcones, home_score: 0, away_score: 0 }])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Ya hay resultados, así que los partidos no se pueden eliminar.',
      ),
    )
    expect(findButton(wrapper, 'Eliminar partidos')).toBeUndefined()
  })
})

describe('FixturesView, creating the schedule', () => {
  it('makes it with one tap and shows it', async () => {
    const fetchMock = apertura()
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('desde el 16 de enero de 2027'))
    await press(wrapper, 'Crear partidos')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    expect(calls(fetchMock, 'POST')).toHaveLength(1)
    expect(calls(fetchMock, 'POST')[0]![1]?.headers).toMatchObject({
      'Idempotency-Key': expect.any(String),
    })
  })

  it('makes it once the signal returns', async () => {
    apertura()
    const wrapper = await open()
    await vi.waitFor(() => expect(findButton(wrapper, 'Crear partidos')).toBeDefined())
    failingFetch()

    await press(wrapper, 'Crear partidos')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Sin señal: los partidos se crearán en cuanto vuelva la conexión.',
      ),
    )
    expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
    expect(pendingCount.value).toBe(1)

    const fetchMock = apertura()
    resetConnectivity()
    await flush()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    expect(calls(fetchMock, 'POST')).toHaveLength(1)
  })

  it('offers it again and explains why when the API refuses', async () => {
    const message = 'El torneo necesita al menos dos equipos para crear los partidos.'
    apertura([], {
      '/tournaments/11/fixtures': (init) =>
        init.method === 'POST' ? jsonResponse(409, { success: false, message }) : ok([]),
    })
    const wrapper = await open()

    await press(wrapper, 'Crear partidos')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        `No se pudo guardar «Crear los partidos del torneo Apertura 2027»: ${message}`,
      ),
    )
    expect(findButton(wrapper, 'Crear partidos')).toBeDefined()
  })

  it.each([{ start_date: null }, { format: null }])(
    'asks to complete the tournament first when it has %j',
    async (missing) => {
      apertura([], { '/leagues/3/tournaments': () => ok([{ ...torneoApertura, ...missing }]) })
      const wrapper = await open()

      await vi.waitFor(() =>
        expect(wrapper.text()).toContain('Antes elige la fecha de inicio y el formato del torneo.'),
      )
      expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
      expect(wrapper.get('a.button').attributes('href')).toBe('/leagues/3/tournaments/11/edit')
    },
  )

  it('asks for two teams first', async () => {
    apertura([], { '/tournaments/11/teams': () => ok([teamRex]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Antes agrega al menos dos equipos al torneo.'),
    )
    expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
    expect(wrapper.get('a.button').attributes('href')).toBe('/leagues/3/tournaments/11')
  })
})

describe('FixturesView, deleting the schedule', () => {
  it('asks first, and can be cancelled', async () => {
    const fetchMock = apertura(drawn)
    const wrapper = await open()

    await press(wrapper, 'Eliminar partidos')
    expect(wrapper.text()).toContain('¿Eliminar todos los partidos?')
    await press(wrapper, 'Cancelar')

    expect(wrapper.text()).not.toContain('¿Eliminar')
    expect(shownRounds(wrapper)).toHaveLength(2)
    expect(calls(fetchMock, 'DELETE')).toHaveLength(0)
  })

  it('deletes it once confirmed, and offers to make another', async () => {
    const fetchMock = apertura(drawn)
    const wrapper = await open()

    await press(wrapper, 'Eliminar partidos')
    await press(wrapper, 'Sí, eliminar')

    await vi.waitFor(() => expect(findButton(wrapper, 'Crear partidos')).toBeDefined())
    expect(shownRounds(wrapper)).toEqual([])
    await vi.waitFor(() => expect(calls(fetchMock, 'DELETE')).toHaveLength(1))
  })

  it('works without signal: it is gone at once', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-fixtures:11', drawn)
    await writeCache(CURRENT_USER_KEY, ana)
    failingFetch()
    const wrapper = await open()

    await press(wrapper, 'Eliminar partidos')
    await press(wrapper, 'Sí, eliminar')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toEqual([]))
    expect(pendingCount.value).toBe(1)
  })
})

describe('FixturesView, matches that moved', () => {
  // Days far from today, so the tests don't depend on when they run.
  const was = { match_date: '2099-01-16', match_time: '18:30', field_name: 'Cancha 2' }
  const movedMatch: Fixture = {
    ...rexHalcones,
    ...was,
    match_date: '2099-01-17',
    moved_at: '2098-12-21T15:00:00.000000Z',
    moved_from: was,
  }
  const notes = (wrapper: VueWrapper) => wrapper.findAll('.moved-note').map((note) => note.text())

  it('says what changed in each, to anyone', async () => {
    apertura([movedMatch, { ...halconesToros, match_date: '2099-01-23' }], {
      '/leagues': () => ok([ligaNorte]),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    expect(notes(wrapper)).toEqual([
      'Cambió de día. Antes: viernes, 16 de enero · 18:30 · Cancha 2',
    ])
    expect(shownRounds(wrapper)[0]).toContain('sábado, 17 de enero · 18:30 · Cancha 2')
  })

  it('says nothing once the match was played', async () => {
    apertura([{ ...movedMatch, home_score: 2, away_score: 1 }])
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(1))
    await settle()
    expect(notes(wrapper)).toEqual([])
  })
})

describe('FixturesView, the day at the league’s fields', () => {
  const was = { match_date: '2027-01-16', match_time: '18:30', field_name: 'Cancha 2' }
  const movedMatch: Fixture = {
    ...rexHalcones,
    ...was,
    match_date: '2027-01-17',
    moved_at: '2027-01-10T15:00:00.000000Z',
    moved_from: was,
  }
  const NOTE = 'Cambió de día. Antes: sábado, 16 de enero · 18:30 · Cancha 2'
  const notes = (wrapper: VueWrapper) => wrapper.findAll('.moved-note').map((note) => note.text())
  const inZone = (timezone?: string) =>
    apertura([movedMatch], {
      '/leagues': () => ok([{ ...ligaNorte, ...(timezone ? { timezone } : {}) }]),
    })

  // Half past midnight in the centre, on the 18th: the day after the match.
  it.each<[string, string | undefined, string[]]>([
    ['is over in Cancún', 'America/Cancun', []],
    ['is over in the centre', 'America/Mexico_City', []],
    ['is over for a league saved before the API told its time zone', undefined, []],
    ['goes on in Mazatlán', 'America/Mazatlan', [NOTE]],
    ['goes on in Tijuana', 'America/Tijuana', [NOTE]],
  ])('tells of a move while the match’s day %s', async (_case, timezone, shown) => {
    clockAt('2027-01-18T06:30:00Z')
    inZone(timezone)
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(1))
    await settle()
    expect(notes(wrapper)).toEqual(shown)
  })

  it('goes by the league’s clock when this phone is a day ahead of it', async () => {
    // Midday on the 18th in Tokyo is the evening of the 17th in Tijuana.
    clockAt('2027-01-18T03:00:00Z')
    inZone('America/Tijuana')
    const wrapper = await open()

    await vi.waitFor(() => expect(notes(wrapper)).toEqual([NOTE]))
  })
})

describe('FixturesView, postponed matches', () => {
  const postponed: Fixture = {
    ...rexHalcones,
    match_time: '18:30',
    field_name: 'Cancha 2',
    postponed_at: '2027-01-10T15:00:00.000000Z',
  }
  const notes = (wrapper: VueWrapper) => wrapper.findAll('.moved-note').map((note) => note.text())

  it('says so to anyone, instead of the day they had', async () => {
    apertura([postponed, halconesToros], { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    expect(shownRounds(wrapper)[0]).toContain('Por reprogramar')
    expect(notes(wrapper)).toEqual(['Pospuesto. Antes: sábado, 16 de enero · 18:30 · Cancha 2'])
    // Only the day it had is in the note.
    expect(shownRounds(wrapper)[0]?.split('sábado, 16 de enero')).toHaveLength(2)
    expect(wrapper.find('[aria-label^="Reprogramar"]').exists()).toBe(false)
  })

  it('stays in its round, though its day passed long ago', async () => {
    apertura([{ ...postponed, match_date: '2020-01-18' }])
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(1))
    expect(notes(wrapper)).toEqual(['Pospuesto. Antes: sábado, 18 de enero · 18:30 · Cancha 2'])
  })

  it('lets the responsible user give it a day, and not a result', async () => {
    apertura([postponed, halconesToros])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(wrapper.find('[aria-label="Reprogramar Team Rex vs. Halcones"]').exists()).toBe(true),
    )
    expect(wrapper.find('[aria-label="Resultado de Team Rex vs. Halcones"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Editar Halcones vs. Toros"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Resultado de Halcones vs. Toros"]').exists()).toBe(true)
  })
})

describe('FixturesView, scorers and cards', () => {
  const stats = (wrapper: VueWrapper) =>
    wrapper
      .findAll('[aria-label^="Goles y tarjetas de"]')
      .map((link) => [link.attributes('aria-label'), link.attributes('href')])
  const played: Fixture = { ...rexHalcones, home_score: 2, away_score: 1 }
  const missed: Fixture = { ...halconesToros, home_score: 3, away_score: 0, no_show_team_id: 9 }

  it('opens the tournament’s lists', async () => {
    apertura(drawn)
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    const lists = wrapper.findAll('a').find((link) => link.text() === 'Goleadores y tarjetas')
    expect(lists?.attributes('href')).toBe('/leagues/3/tournaments/11/stats')
  })

  it('lets the responsible user note them of any match that was played', async () => {
    apertura([played, halconesToros])
    const wrapper = await open()

    await vi.waitFor(() => expect(stats(wrapper)).toHaveLength(1))
    await settle()
    expect(stats(wrapper)).toEqual([
      ['Goles y tarjetas de Team Rex vs. Halcones', `${PATH}/21/stats`],
    ])
  })

  it('has none to note of a match a team missed', async () => {
    apertura([missed])
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Toros no se presentó.'))
    await settle()
    expect(stats(wrapper)).toEqual([])
  })

  it('shows anyone else the matches that have something noted', async () => {
    apertura(
      [
        { ...played, has_stats: true },
        { ...halconesToros, home_score: 0, away_score: 0, has_stats: false },
      ],
      { '/leagues': () => ok([ligaNorte]) },
    )
    const wrapper = await open()

    await vi.waitFor(() => expect(stats(wrapper)).toHaveLength(1))
    await settle()
    expect(stats(wrapper)).toEqual([
      ['Goles y tarjetas de Team Rex vs. Halcones', `${PATH}/21/stats`],
    ])
    expect(wrapper.find('[aria-label^="Resultado de"]').exists()).toBe(false)
  })

  it('words it as American football does', async () => {
    apertura([played], { '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) })
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(
        wrapper.find('[aria-label="Puntos por jugador de Team Rex vs. Halcones"]').exists(),
      ).toBe(true),
    )
    expect(wrapper.findAll('a').some((link) => link.text() === 'Anotadores')).toBe(true)
  })
})

describe('FixturesView, playoffs', () => {
  const API = '/tournaments/11/playoffs'
  const over = drawn.map((fixture) => ({ ...fixture, home_score: 1, away_score: 0 }))
  const final: Fixture = {
    ...rexHalcones,
    id: 31,
    round: 3,
    stage: 5,
    bracket_position: 1,
    match_date: '2027-01-30',
  }
  const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="playoffs-title"]')

  /** Every regular match played, between eight teams. */
  function eightTeams(): Fixture[] {
    const teams = Array.from({ length: 8 }, (_, id) => ({ id, team_name: `Equipo ${id}` }))

    return [0, 2, 4, 6].map((id) => ({
      ...over[0]!,
      id,
      home_team: teams[id]!,
      away_team: teams[id + 1]!,
    }))
  }

  /** A tournament whose API makes and deletes the final. */
  function withPlayoffs(initial: Fixture[], answers: Answers = {}) {
    let fixtures = initial

    return apertura([], {
      '/tournaments/11/fixtures': () => ok(fixtures),
      [API]: (init) => {
        fixtures = init.method === 'POST' ? [...over, final] : over

        return ok(fixtures)
      },
      ...answers,
    })
  }

  function sent(fetchMock: ReturnType<typeof fakeApi>) {
    return fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith(API))
      .map(([, init]) => [init?.method, init?.body ? JSON.parse(String(init.body)) : undefined])
  }

  it('wait for every result', async () => {
    withPlayoffs([over[0]!, halconesToros])
    const wrapper = await open()

    await vi.waitFor(() =>
      expect(card(wrapper).text()).toContain(
        'Podrás crearla cuando todos los partidos tengan resultado.',
      ),
    )
    expect(findButton(wrapper, 'Crear liguilla')).toBeUndefined()
  })

  it('are created with one tap and shown first', async () => {
    const fetchMock = withPlayoffs(over)
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).find('form').exists()).toBe(true))
    expect(card(wrapper).get('select').element.value).toBe('2')

    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(3))
    expect(shownRounds(wrapper)[0]).toContain('Final')
    expect(shownRounds(wrapper)[0]).not.toContain('Descansa')
    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        ['POST', { teams: 2, legs: 1, final_legs: 1, third_place: false }],
      ]),
    )
    // The results they were made from stay.
    const results = wrapper.findAll('[aria-label^="Resultado de"]')
    expect(results).toHaveLength(1)
    expect(results[0]!.attributes('href')).toContain('/fixtures/31/result')
  })

  it('offer every number of teams there is, leaving someone out at first', async () => {
    const fetchMock = withPlayoffs(eightTeams())
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).find('select').exists()).toBe(true))
    const select = card(wrapper).get('select')

    expect(select.element.value).toBe('4')
    expect(select.findAll('option').map((option) => option.text())).toEqual(
      expect.arrayContaining([
        '2 equipos: solo la final',
        '4 equipos: desde semifinales',
        '8 equipos: desde cuartos de final',
      ]),
    )
    await select.setValue('8')
    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        ['POST', { teams: 8, legs: 1, final_legs: 1, third_place: false }],
      ]),
    )
  })

  it('can be two matches per tie, with one more for third place', async () => {
    const fetchMock = withPlayoffs(eightTeams())
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).findAll('select')).toHaveLength(3))
    const [size, ties, thirdPlace] = card(wrapper).findAll('select')
    const options = () =>
      ties!
        .findAll('option')
        .slice(1)
        .map((option) => option.text())

    // One match each and no third place, until asked.
    expect([ties!.element.value, thirdPlace!.element.value]).toEqual(['1', '0'])
    expect(card(wrapper).text()).toContain('Cada serie es un solo partido en casa del mejor')
    expect(card(wrapper).text()).toContain('si empatan, hay penales')
    expect(options()).toEqual([
      'Un solo partido',
      'Ida y vuelta, menos la final',
      'Ida y vuelta, con la final',
    ])

    await ties!.setValue('2')
    expect(card(wrapper).text()).toContain(
      'la vuelta es en casa del mejor ubicado y gana quien anote más goles entre los dos partidos',
    )
    expect(card(wrapper).text()).toContain('Si empatan en el global, hay penales.')
    expect(card(wrapper).text()).toContain('La final es un solo partido.')

    // A final alone has no ties before it, nor anyone to play for third place.
    await size!.setValue('2')
    expect(options()).toEqual(['Un solo partido', 'Ida y vuelta'])
    expect(ties!.element.value).toBe('1')
    expect(card(wrapper).findAll('select')).toHaveLength(2)

    await size!.setValue('4')
    await ties!.setValue('3')
    expect(card(wrapper).text()).not.toContain('La final es un solo partido.')
    await card(wrapper).findAll('select')[2]!.setValue('1')
    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        ['POST', { teams: 4, legs: 2, final_legs: 2, third_place: true }],
      ]),
    )
  })

  it('can be a final of two matches', async () => {
    const fetchMock = withPlayoffs(over)
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).findAll('select')).toHaveLength(2))

    await card(wrapper).findAll('select')[1]!.setValue('3')
    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() =>
      expect(sent(fetchMock)).toEqual([
        ['POST', { teams: 2, legs: 2, final_legs: 2, third_place: false }],
      ]),
    )
  })

  it('show each match of a tie, and who won it over both', async () => {
    const [rex, rival] = [rexHalcones.home_team, rexHalcones.away_team]
    const leg = (id: number, number: number, fields: Partial<Fixture>): Fixture => ({
      ...final,
      id,
      stage: 4,
      leg: number,
      home_team: number === 1 ? rival : rex,
      away_team: number === 1 ? rex : rival,
      ...fields,
    })
    withPlayoffs([
      ...over,
      leg(41, 1, { home_score: 2, away_score: 0, match_date: '2027-01-30' }),
      leg(42, 2, { home_score: 3, away_score: 0, match_date: '2027-02-06' }),
      // The other semifinal: only its first leg has a result.
      leg(43, 1, { bracket_position: 2, home_score: 1, away_score: 1, match_date: '2027-01-31' }),
      leg(44, 2, { bracket_position: 2, match_date: '2027-02-07' }),
      { ...final, id: 45, stage: 6, round: 4, home_team: toros, away_team: rival },
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(4))
    await settle()
    const [semifinals, thirdPlace] = shownRounds(wrapper)
    expect(semifinals).toContain('Semifinales')
    expect(semifinals).toContain('Ida · sábado, 30 de enero')
    expect(semifinals).toContain('Vuelta · sábado, 6 de febrero')
    expect(semifinals).toContain('Global: 3 – 2. Gana Team Rex.')
    expect(semifinals!.match(/Global/g)).toHaveLength(1)
    expect(thirdPlace).toContain('Tercer lugar')
    expect(thirdPlace).toContain('Toros vs. Halcones')
    expect(thirdPlace).not.toContain('Ida')

    // A first leg holds once its second has a result; a second waits for its first.
    const results = wrapper
      .findAll('[aria-label^="Resultado de"]')
      .map((link) => link.attributes('href')!.split('/').at(-2))
    expect(results).toEqual(['43', '42', '44', '45'])
  })

  it('are created once the signal returns', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [torneoApertura])
    await writeCache('tournament-fixtures:11', over)
    await writeCache(CURRENT_USER_KEY, ana)
    failingFetch()
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).find('form').exists()).toBe(true))

    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Sin señal: la liguilla se creará en cuanto vuelva la conexión.',
      ),
    )
    expect(card(wrapper).exists()).toBe(false)

    withPlayoffs(over)
    resetConnectivity()
    await flush()
    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(3))
    expect(pendingCount.value).toBe(0)
  })

  it('are deleted after asking, while they have no results', async () => {
    const fetchMock = withPlayoffs([...over, final])
    const wrapper = await open()

    await press(wrapper, 'Eliminar liguilla')
    await press(wrapper, 'Cancelar')
    expect(sent(fetchMock)).toEqual([])

    await press(wrapper, 'Eliminar liguilla')
    await press(wrapper, 'Sí, eliminar')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    await vi.waitFor(() => expect(sent(fetchMock)).toEqual([['DELETE', undefined]]))
  })

  it('name the champion, and can no longer be deleted', async () => {
    withPlayoffs([
      ...over,
      { ...final, home_score: 1, away_score: 1, home_penalties: 3, away_penalties: 4 },
    ])
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain('Campeón: Halcones'))
    await settle()
    expect(shownRounds(wrapper)[0]).toContain('Team Rex 1 (3) – (4) 1 Halcones')
    expect(card(wrapper).exists()).toBe(false)
  })

  it('are only looked at by anyone else', async () => {
    withPlayoffs([...over, final], { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(3))
    await settle()
    expect(card(wrapper).exists()).toBe(false)
  })
})

describe('FixturesView, American football', () => {
  const over = drawn.map((fixture) => ({ ...fixture, home_score: 21, away_score: 14 }))
  const final: Fixture = { ...rexHalcones, id: 31, round: 3, stage: 5, bracket_position: 1 }
  const card = (wrapper: VueWrapper) => wrapper.find('[aria-labelledby="playoffs-title"]')
  const football = { '/leagues/3/tournaments': () => ok([{ ...torneoApertura, sport: 2 }]) }

  it('calls its playoffs the postseason, played until someone wins', async () => {
    let fixtures: Fixture[] = over
    const fetchMock = apertura([], {
      ...football,
      '/tournaments/11/fixtures': () => ok(fixtures),
      '/tournaments/11/playoffs': () => {
        fixtures = [...over, final]

        return ok(fixtures)
      },
    })
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).find('form').exists()).toBe(true))

    expect(card(wrapper).get('h2').text()).toBe('Postemporada')
    expect(card(wrapper).text()).toContain('se juega tiempo extra hasta que alguien gane')
    expect(card(wrapper).text()).toContain('Mientras haya postemporada')
    expect(card(wrapper).text()).not.toContain('penales')
    expect(findButton(wrapper, 'Crear postemporada')).toBeDefined()
    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(3))
    await vi.waitFor(() => expect(findButton(wrapper, 'Eliminar postemporada')).toBeDefined())
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/tournaments/11/playoffs')),
    ).toHaveLength(1)
  })

  it('says so too while they wait for the signal', async () => {
    await writeCache('leagues', [ligaDeAna])
    await writeCache('league-tournaments:3', [{ ...torneoApertura, sport: 2 }])
    await writeCache('tournament-fixtures:11', over)
    await writeCache(CURRENT_USER_KEY, ana)
    failingFetch()
    const wrapper = await open()
    await vi.waitFor(() => expect(card(wrapper).find('form').exists()).toBe(true))

    await card(wrapper).get('form').trigger('submit')

    await vi.waitFor(() =>
      expect(wrapper.text()).toContain(
        'Sin señal: la postemporada se creará en cuanto vuelva la conexión.',
      ),
    )
  })
})

describe('FixturesView, groups', () => {
  const enGrupos = { ...torneoApertura, group_count: 2 }
  const lobos = { ...teamRex, id: 10, team_name: 'Lobos' }
  const osos = { ...teamRex, id: 11, team_name: 'Osos' }
  const inGroups = (...groups: (number | null)[]) =>
    [teamRex, halcones, lobos, osos].map((team, index) => ({
      ...team,
      group_number: groups[index] ?? null,
    }))
  /** Group A's match of the first round, and group B's. */
  const groupA: Fixture = { ...rexHalcones, group_number: 1 }
  const groupB: Fixture = {
    ...rexHalcones,
    id: 30,
    group_number: 2,
    match_time: '18:30',
    home_team: { id: 10, team_name: 'Lobos' },
    away_team: { id: 11, team_name: 'Osos' },
  }

  const twoGroups = (teams: unknown[], initial: Fixture[] = [], answers: Answers = {}) =>
    apertura(initial, {
      '/leagues/3/tournaments': () => ok([enGrupos]),
      '/tournaments/11/teams': () => ok(teams),
      ...answers,
    })

  it('says which group each match is of', async () => {
    twoGroups(inGroups(1, 1, 2, 2), [groupA, groupB], { '/leagues': () => ok([ligaNorte]) })
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(1))
    const [first] = shownRounds(wrapper)
    expect(first).toContain('Grupo A · sábado, 16 de enero')
    expect(first).toContain('Grupo B · sábado, 16 de enero · 18:30')
    expect(first).not.toContain('Descansa')
  })

  it('names no group in a tournament of one', async () => {
    apertura(drawn)
    const wrapper = await open()

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(2))
    expect(wrapper.text()).not.toContain('Grupo')
  })

  it('says how the groups count before creating the matches', async () => {
    const fetchMock = twoGroups(inGroups(1, 1, 2, null), [], {
      '/tournaments/11/fixtures': (init) => ok(init.method === 'POST' ? [groupA, groupB] : []),
    })
    const wrapper = await open()

    await vi.waitFor(() => expect(findButton(wrapper, 'Crear partidos')).toBeDefined())
    expect(wrapper.text()).toContain(
      'Cada equipo juega contra los de su grupo. Los equipos que no tengan grupo se sortean entre los grupos con menos equipos.',
    )
    expect(wrapper.text()).toContain(
      'Mientras haya partidos no podrás cambiar los equipos, la fecha de inicio, el formato ni los grupos.',
    )

    await press(wrapper, 'Crear partidos')

    await vi.waitFor(() => expect(calls(fetchMock, 'POST')).toHaveLength(1))
  })

  it('says nothing of groups before creating the matches of a tournament of one', async () => {
    apertura()
    const wrapper = await open()

    await vi.waitFor(() => expect(findButton(wrapper, 'Crear partidos')).toBeDefined())
    expect(wrapper.text()).not.toContain('Cada equipo juega contra los de su grupo.')
  })

  it.each([
    [
      'two teams for each group',
      inGroups(1, 1, 2).slice(0, 3),
      'Antes agrega al menos 4 equipos al torneo: dos por cada uno de sus 2 grupos.',
    ],
    [
      'two teams in every group',
      inGroups(1, 1, 1, 2),
      'Cada grupo necesita al menos dos equipos. Antes mueve un equipo al Grupo B.',
    ],
  ])('asks for %s first', async (_case, teams, message) => {
    twoGroups(teams)
    const wrapper = await open()

    await vi.waitFor(() => expect(wrapper.text()).toContain(message))
    expect(findButton(wrapper, 'Crear partidos')).toBeUndefined()
    expect(wrapper.get('a.button').text()).toBe('Ver equipos y grupos')
    expect(wrapper.get('a.button').attributes('href')).toBe('/leagues/3/tournaments/11')
  })

  it('keeps the groups of the teams drawn as the matches were made', async () => {
    twoGroups(inGroups(1, null, 2, null), [], {
      '/tournaments/11/fixtures': (init) => ok(init.method === 'POST' ? [groupA, groupB] : []),
    })
    const wrapper = await open()

    await press(wrapper, 'Crear partidos')

    await vi.waitFor(() => expect(shownRounds(wrapper)).toHaveLength(1))
    await vi.waitFor(async () =>
      expect(
        (
          await readCache<{ id: number; group_number: number | null }[]>('tournament-teams:11')
        )?.data.map((team) => [team.id, team.group_number]),
      ).toEqual([
        [7, 1],
        [8, 1],
        [10, 2],
        [11, 2],
      ]),
    )
  })
})
